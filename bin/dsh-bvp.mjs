#!/usr/bin/env node
// dsh-bvp CLI — run the BVP request loop.
//
//   dsh-bvp                          console mode, default request
//   dsh-bvp "build a snake game"     console mode, your request
//   dsh-bvp --web                    stock dsh Web UI with the bvp tool loaded
//   dsh-bvp --web --port 3080        Web UI port (dsh default: 3080)
//   dsh-bvp --web --no-open          do not open a browser
//   dsh-bvp --request "..."          console mode request (flag form)
//   dsh-bvp --help
//
// --web launches the stock DeepSeek Harness Web UI (dsh web) with
// patches/bvp-web.yml, which inserts the compiled BVP plugins from dist/.
// The bundle builds on demand (npm run build). Environment comes from the
// shell plus .env.local in the repo root when present; OPENAI_API_KEY and
// OPENAI_BASE_URL feed the provider adapter.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const usage = `dsh-bvp — the BVP request loop

Usage:
  dsh-bvp [request]           run the loop (console mode)
  dsh-bvp --web [--port N]    stock dsh Web UI with the bvp tool (default port 3080)
  dsh-bvp --web --no-open     do not open a browser
  dsh-bvp --request "..."     run the loop with a specific request
  dsh-bvp --help              this help

Environment:
  OPENAI_API_KEY              required, API key for the model endpoint
  OPENAI_BASE_URL             optional, OpenAI-wire endpoint (default https://api.openai.com/v1)
  BVP_RUNSC                   optional, gVisor runtime path
  BVP_WORKSPACE_IMAGE         optional, sandbox base image

Setup: make setup checks the environment; make web starts the stock dsh Web
UI (needs the dsh CLI: make deps-dsh); make console runs the loop in a
terminal.
`

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)

let web = false
let port = null
let noOpen = false
let request = null
let help = false
const positional = []

for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--web') web = true
  else if (a === '--port') port = argv[++i]
  else if (a === '--no-open') noOpen = true
  else if (a === '--request') request = argv[++i]
  else if (a === '--help' || a === '-h') help = true
  else if (a.startsWith('--')) {
    console.error('dsh-bvp: unknown flag ' + a)
    process.exit(2)
  } else positional.push(a)
}

if (help) {
  console.log(usage)
  process.exit(0)
}
if (!request && positional.length) request = positional.join(' ')

// Environment: the shell wins; .env.local fills gaps and never overrides.
const env = { ...process.env }
const envFile = join(root, '.env.local')
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (!m || m[1] in env) continue
    let v = m[2]
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1)
    }
    env[m[1]] = v
  }
}

function run(cmd, args, spawnEnv) {
  const child = spawn(cmd, args, { cwd: root, env: spawnEnv, stdio: 'inherit' })
  child.on('error', (e) => {
    if (e.code === 'ENOENT' && cmd === 'dsh') {
      console.error('dsh-bvp: dsh not found on PATH — run: make deps-dsh')
    } else {
      console.error(`dsh-bvp: ${cmd} failed to start — ${e.message}`)
    }
    process.exit(1)
  })
  child.on('exit', (code) => process.exit(code ?? 0))
}

if (web) {
  if (port && !/^\d+$/.test(String(port))) {
    console.error('dsh-bvp: --port needs a number')
    process.exit(2)
  }
  // Build the dsh plugin bundle on demand.
  if (!existsSync(join(root, 'dist', 'bvp-tool.js'))) {
    console.log('dsh-bvp: building the dsh plugin bundle (npm run build)...')
    const b = spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' })
    if (b.status !== 0) process.exit(b.status ?? 1)
  }
  const args = ['web', '--patch', join(root, 'patches', 'bvp-web.yml')]
  if (port) args.push('--port', String(port))
  if (noOpen) args.push('--no-open')
  run('dsh', args, env)
} else {
  if (request) env.BVP_REQUEST = request
  run(
    process.execPath,
    ['--import', 'tsx', join(root, 'run-composition.mjs'), join(root, 'cordis.yml')],
    env,
  )
}