/**
 * No transpilation is needed: the Host entry is native ESM and the browser
 * entry is the ModuleLoader factory documented by DSH. This build step checks
 * the complete file set, manifest/patch contract, metadata, and syntax of every
 * shipped JavaScript runtime file before the caller installs the directory.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const checked = []

function fail(message) {
  failures.push(message)
}

function readJson(relative) {
  try {
    return JSON.parse(readFileSync(path.join(root, relative), 'utf8'))
  } catch (error) {
    fail(`${relative}: ${error.message}`)
    return null
  }
}

function assert(condition, message) {
  if (!condition) fail(message)
}

const pkg = readJson('package.json')
if (pkg) {
  assert(pkg.name === '@dsh-local/view-a54124be-f2ce-43d6-91f9-c42f73626654', 'package.json must keep the exact reserved package name')
  assert(typeof pkg.version === 'string' && /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(pkg.version), 'package.json needs a semver version')
  assert(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch must be ./cordis.patch.yml')
  assert(pkg.dsh?.client?.platform === 'web' && pkg.dsh.client.immediately === true, 'dsh.client must be an immediately loaded web module')
  assert(pkg.exports?.['.'] === './index.js', 'the package root export must be ./index.js')
  assert(pkg.exports?.['./client'] === './client.js', 'the ./client export must be ./client.js')
  assert(pkg.exports?.['./icon'] === './icon.svg', 'the ./icon export must be ./icon.svg')
  for (const [key, target] of Object.entries(pkg.exports ?? {})) {
    if (key === './locale/*.json') {
      assert(target === './locale/*.json', 'locale export must point at ./locale/*.json')
      assert(existsSync(path.join(root, 'locale', 'en.json')) && existsSync(path.join(root, 'locale', 'zh.json')), 'both locale JSON files must exist')
    } else {
      assert(typeof target === 'string' && !target.includes('*') && existsSync(path.join(root, target)), `export ${key} -> ${t0(target)} is missing`)
    }
  }
  const requiredFiles = ['index.js', 'client.js', 'src', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'README.md']
  for (const entry of requiredFiles) assert(pkg.files?.includes(entry), `package.json files must include ${entry}`)
}

function t0(value) {
  return typeof value === 'string' ? value : String(value)
}

const patch = readJson('cordis.patch.yml')
if (Array.isArray(patch)) {
  assert(patch.length === 1, 'patch must contain exactly one operation')
  for (const operation of patch) {
    assert(Object.keys(operation).length === 1 && Array.isArray(operation.insert), 'each patch operation must be { insert: [...] } only')
    for (const row of operation.insert ?? []) {
      assert(operation.insert.length === 1, 'this panel inserts one Host row')
      assert(typeof row.id === 'string' && row.id.startsWith(`${pkg.name}:`), 'inserted ids must start with the package name plus a colon')
      assert(row.name === pkg.name || (typeof row.name === 'string' && row.name.startsWith(`${pkg.name}/`)), 'inserted module must be this package or an export')
      assert(row.id === `${pkg.name}:host`, 'unexpected inserted id')
      assert(row.name === pkg.name, 'unexpected inserted module')
      assert(Object.keys(row).every((key) => ['id', 'name', 'config'].includes(key)), 'inserted row has unexpected fields')
      assert(row.config === undefined || (row.config !== null && typeof row.config === 'object' && !Array.isArray(row.config)), 'inserted config must be an object')
    }
  }
} else {
  fail('cordis.patch.yml must parse as a plain JSON/YAML array')
}

for (const locale of ['en', 'zh']) {
  const data = readJson(`locale/${locale}.json`)
  assert(typeof data?.meta?.title === 'string' && data.meta.title.trim().length > 0, `${locale}: meta.title is required`)
  assert(typeof data?.meta?.description === 'string' && data.meta.description.length > 80, `${locale}: meta.description must explain the delivered behavior`)
  assert(!('detail' in (data?.meta ?? {})), `${locale}: no optional detail image is shipped, so meta.detail must be omitted`)
}

const iconPath = path.join(root, 'icon.svg')
if (existsSync(iconPath)) {
  const icon = readFileSync(iconPath, 'utf8')
  assert(statSync(iconPath).size <= 256 * 1024, 'icon.svg must stay below 256 KiB')
  assert(/^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(icon), 'icon.svg must be a self-contained SVG')
  assert(/viewBox="0 0 36 36"/.test(icon) && /width="36"/.test(icon) && /height="36"/.test(icon), 'icon.svg must use the 36px artwork canvas')
  assert(!/<(?:script|style|image|foreignObject)\b/i.test(icon), 'icon.svg must contain only static geometry')
}

const runtimeFiles = [
  'index.js',
  'client.js',
  'src/policy.js',
  'src/preferences.js',
  'src/hardware.js',
  'scripts/build.mjs',
]
for (const relative of runtimeFiles) {
  const result = spawnSync(process.execPath, ['--check', path.join(root, relative)], { encoding: 'utf8' })
  if (result.status !== 0) fail(`${relative}: syntax check failed\n${result.stderr || result.stdout}`)
  else checked.push(relative)
}

const client = readFileSync(path.join(root, 'client.js'), 'utf8')
assert(client.includes(`id: '${pkg.name}'`), 'client ModuleLoader id must equal the package name')
assert(client.includes(`const KIND = '${pkg.name}'`), 'client tab kind must equal the package name')
assert(client.includes("ctx.slots.inject('sidebar.right.pane.tab'"), 'client must fill sidebar.right.pane.tab')
assert(client.includes("ctx.slots.inject('sidebar.right.pane.tab.title'"), 'client must fill sidebar.right.pane.tab.title')
assert(client.includes('ctx.sidebarRightTabs.register'), 'client must register a right-sidebar tab type')
assert(client.includes('ctx.sidebarRight.closeIn(tab.sessionId, tab.tabId)'), 'client teardown must close only owned sidebar tabs')
assert(client.includes('window.__ModuleLoader__.load'), 'client must use the browser ModuleLoader factory')
assert(!/@deepseek-ai\/dsh-client-ui-primitives/.test(client), 'client must not import a Harness client package')
assert(!/\b(?:document|window)\.(?:body|documentElement)\./.test(client), 'client must not write outside its React tree')

if (failures.length > 0) {
  console.error(`Build check failed (${failures.length}):`)
  for (const failure of failures) console.error(` - ${failure}`)
  process.exit(1)
}

console.log(`Built and verified ${pkg.name}@${pkg.version}`)
console.log(`Runtime syntax checked: ${checked.length} files`)
console.log(`Exports: ${Object.keys(pkg.exports).join(', ')}`)
console.log('Display metadata: locale/en.json, locale/zh.json; icon.svg present and static')
