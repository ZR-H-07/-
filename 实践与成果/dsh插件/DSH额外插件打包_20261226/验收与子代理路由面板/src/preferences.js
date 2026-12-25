import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { normalizePreferences, PREFERENCES_VERSION } from './policy.js'

export const PREFERENCES_FILE = 'preferences.json'

export function preferencesPath(dataDir) {
  return path.join(dataDir, PREFERENCES_FILE)
}

/**
 * Read plugin-owned JSON. A missing file is a first run. Malformed data is
 * copied aside before a clean default is initialized; unreadable data throws
 * so the UI can say persistence is unavailable instead of overwriting it.
 */
export function loadPreferences(dataDir) {
  const file = preferencesPath(dataDir)
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  let normalized = null
  try {
    normalized = normalizePreferences(JSON.parse(text))
  } catch {
    normalized = null
  }
  if (normalized !== null) return normalized
  try {
    renameSync(file, `${file}.corrupt-${Date.now()}`)
  } catch {
    // The caller still starts clean; a future save may replace unreadable data.
  }
  return null
}

/** Durable before the in-memory preferences are committed by the caller. */
export function savePreferences(dataDir, preferences) {
  const normalized = normalizePreferences(preferences)
  if (normalized === null) throw new Error('Refusing to persist invalid verification-routing preferences')
  if (normalized.version !== PREFERENCES_VERSION) throw new Error('Unsupported preferences version')
  mkdirSync(dataDir, { recursive: true })
  const file = preferencesPath(dataDir)
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temporary, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
}
