// Development runner (`npm run dev`): starts the server and restarts it when
// source, the Prisma schema or a migration changes. Every (re)start first runs
// `prisma migrate deploy` and `prisma generate`, so a migration that lands
// while the server is running is applied without a manual step.
//
// Set DEV_WATCH_POLL=1 where file events don't reach the process (some
// macOS/Windows Docker bind mounts): the watched paths are then checked once a
// second instead.
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync, watch } from 'node:fs'
import path from 'node:path'

const WATCHED = ['src', 'prisma', 'prisma.config.ts']
const EXTENSIONS = new Set(['.ts', '.json', '.prisma', '.sql'])
const COMMAND = 'npm run db:deploy && npm run db:generate && tsx src/server.ts'
const DEBOUNCE_MS = 300

function isRelevant(file) {
  if (!EXTENSIONS.has(path.extname(file))) return false
  return !file.endsWith('.test.ts') && !file.split(path.sep).includes('__tests__')
}

let child = null
let stopping = false

function start() {
  // Own process group, so a restart also stops the server npm/tsx started.
  child = spawn(COMMAND, { shell: true, stdio: 'inherit', detached: true })
  const started = child
  child.on('exit', (code) => {
    if (child !== started) return
    child = null
    if (!stopping && code) console.log(`[dev] exited with code ${code}, waiting for changes`)
  })
}

function stop() {
  const running = child
  if (!running) return Promise.resolve()
  return new Promise((resolve) => {
    const force = setTimeout(() => signal(running, 'SIGKILL'), 5000)
    running.once('exit', () => {
      clearTimeout(force)
      resolve()
    })
    signal(running, 'SIGTERM')
  })
}

function signal(proc, name) {
  try {
    process.kill(-proc.pid, name)
  } catch {
    // Already gone.
  }
}

let timer = null
let restarting = false
let again = false

function changed(file) {
  if (file && !isRelevant(file)) return
  clearTimeout(timer)
  timer = setTimeout(restart, DEBOUNCE_MS)
}

async function restart() {
  if (restarting) {
    again = true
    return
  }
  restarting = true
  console.log('[dev] change detected, restarting')
  await stop()
  if (!stopping) start()
  restarting = false
  if (again) {
    again = false
    changed()
  }
}

function snapshot() {
  let newest = 0
  let count = 0
  const visit = (target) => {
    let stats
    try {
      stats = statSync(target)
    } catch {
      return
    }
    if (stats.isDirectory()) {
      for (const entry of readdirSync(target)) visit(path.join(target, entry))
    } else if (isRelevant(target)) {
      count += 1
      newest = Math.max(newest, stats.mtimeMs)
    }
  }
  WATCHED.forEach(visit)
  return `${count}:${newest}`
}

if (process.env.DEV_WATCH_POLL) {
  let last = snapshot()
  setInterval(() => {
    const next = snapshot()
    if (next !== last) {
      last = next
      changed()
    }
  }, 1000)
} else {
  for (const target of WATCHED) {
    if (!existsSync(target)) continue
    if (statSync(target).isDirectory()) {
      watch(target, { recursive: true }, (_event, file) => changed(file ?? ''))
    } else {
      // Watch the folder, not the file: an editor that saves by renaming a
      // temporary file over it would otherwise end the watch.
      watch(path.dirname(target), (_event, file) => {
        if (file === path.basename(target)) changed(target)
      })
    }
  }
}

for (const name of ['SIGINT', 'SIGTERM']) {
  process.on(name, async () => {
    stopping = true
    await stop()
    process.exit(0)
  })
}

start()
