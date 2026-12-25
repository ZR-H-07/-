import { spawn } from 'node:child_process'
import os from 'node:os'
import { cpuSafeParallelism, gpuSafeParallelism, GPU_MIN_FREE_MIB } from './policy.js'

// nvidia-smi on Windows can take several seconds on first call (cold driver /
// NVML init). Measured here: ~2.4s for a successful RTX 5060 query, so 1.8s
// falsely reported "No NVIDIA GPU". Keep the probe bounded but generous.
const PROBE_TIMEOUT_MS = 12000
const MAX_PROBE_OUTPUT = 64 * 1024

function roundGiB(bytes) {
  return Number.isFinite(bytes) ? Math.round((bytes / (1024 ** 3)) * 10) / 10 : null
}

function probeNvidia(timeoutMs) {
  return new Promise((resolve) => {
    let child
    let settled = false
    let stdout = ''
    let stderr = ''
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    let timer
    try {
      child = spawn('nvidia-smi', [
        '--query-gpu=index,name,memory.total,memory.free,utilization.gpu',
        '--format=csv,noheader,nounits',
      ], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
      })
    } catch (error) {
      resolve({ available: false, reason: 'spawn-failed', detail: String(error?.message || error), devices: [] })
      return
    }
    timer = setTimeout(() => {
      try { child.kill() } catch { /* already gone */ }
      finish({ available: false, reason: 'timeout', devices: [] })
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_PROBE_OUTPUT) stdout += chunk.slice(0, MAX_PROBE_OUTPUT - stdout.length)
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4096) stderr += chunk.slice(0, 4096 - stderr.length)
    })
    child.on('error', (error) => {
      finish({
        available: false,
        reason: error?.code === 'ENOENT' ? 'not-found' : 'spawn-failed',
        detail: String(error?.message || error),
        devices: [],
      })
    })
    child.on('close', (code) => {
      if (settled) return
      if (code !== 0) {
        finish({ available: false, reason: 'command-failed', detail: stderr.trim().slice(0, 400), devices: [] })
        return
      }
      const devices = []
      for (const line of stdout.split(/\r?\n/)) {
        if (line.trim() === '') continue
        const parts = line.split(',').map((part) => part.trim())
        if (parts.length < 5) continue
        const tail = parts.slice(-3)
        const total = Number(tail[0])
        const free = Number(tail[1])
        const util = Number(tail[2])
        if (![total, free, util].every(Number.isFinite)) continue
        const index = Number.parseInt(parts[0], 10)
        const name = parts.slice(1, -3).join(', ').trim() || 'NVIDIA GPU'
        devices.push({
          index: Number.isFinite(index) ? index : devices.length,
          name,
          memoryTotalMiB: Math.max(0, Math.round(total)),
          memoryFreeMiB: Math.max(0, Math.round(free)),
          utilizationPct: Math.max(0, Math.min(100, Math.round(util))),
        })
      }
      if (devices.length === 0) {
        finish({ available: false, reason: 'no-devices', devices: [] })
        return
      }
      const safeParallelism = gpuSafeParallelism(devices)
      finish({
        available: true,
        reason: safeParallelism === 0 ? 'low-memory' : null,
        devices: devices.map((device) => ({
          ...device,
          recommendedSlots: Number.isFinite(device.memoryFreeMiB) && device.memoryFreeMiB >= GPU_MIN_FREE_MIB ? 1 : 0,
        })),
        safeParallelism,
      })
    })
  })
}

/** Read-only local hardware sample. It launches no compute workload. */
export async function probeHardware({ timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  const cpus = os.cpus()
  const logicalCores = typeof os.availableParallelism === 'function'
    ? os.availableParallelism()
    : (cpus.length || 1)
  let gpu
  try {
    gpu = await probeNvidia(timeoutMs)
  } catch (error) {
    gpu = { available: false, reason: 'probe-failed', detail: String(error?.message || error), devices: [] }
  }
  if (!Number.isFinite(gpu.safeParallelism)) gpu.safeParallelism = gpuSafeParallelism(gpu.devices)
  return {
    cpu: {
      logicalCores,
      safeParallelism: cpuSafeParallelism(logicalCores),
    },
    gpu,
    memory: {
      totalGiB: roundGiB(os.totalmem()),
      freeGiB: roundGiB(os.freemem()),
    },
    probedAt: Date.now(),
  }
}

export { probeNvidia }
