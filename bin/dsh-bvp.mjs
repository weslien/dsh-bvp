#!/usr/bin/env node
// dsh-bvp CLI — run the BVP request loop.
//
//   dsh-bvp                          console mode, default request
//   dsh-bvp "build a snake game"     console mode, your request
//   dsh-bvp --web                    web dashboard on localhost, submit requests on the page
//   dsh-bvp --web --port 4173        dashboard port (default 4173)
//   dsh-bvp --request "..."          console mode request (flag form)
//   dsh-bvp --help
//
// The CLI parses flags here, then hands off to run-composition.mjs in a child
// process (node --import tsx), exactly like "npm start". The composition path
// picks console (cordis.yml) or web mode (web.yml). Web mode sets BVP_WEB=1
// so the loop plugin stays idle until the dashboard submits a request.
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const usage = `dsh-bvp — the BVP request loop

Usage:
  dsh-bvp [request]           run the loop (console mode)
  dsh-bvp --web [--port N]    run the loop behind the web dashboard (default port 4173)
  dsh-bvp --request "..."     run the loop with a specific request
  dsh-bvp --help              this help

Environment:
  OPENAI_API_KEY              required, API key for the model endpoint
  OPENAI_BASE_URL             optional, OpenAI-wire endpoint (default https://api.openai.com/v1)
  BVP_RUNSC                   optional, gVisor runtime path
  BVP_WORKSPACE_IMAGE         optional, sandbox base image
`

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)

let web = false
let port = null
let request = null
let help = false
const positional = []

for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--web') web = true
  else if (a === '--port') port = argv[++i]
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

const env = { ...process.env }
if (request) env.BVP_REQUEST = request
if (web) {
  env.BVP_WEB = '1'
  if (port) {
    if (!/^\d+$/.test(String(port))) {
      console.error('dsh-bvp: --port needs a number')
      process.exit(2)
    }
    env.BVP_WEB_PORT = String(port)
  }
}

const config = web ? 'web.yml' : 'cordis.yml'
const child = spawn(process.execPath, ['--import', 'tsx', join(root, 'run-composition.mjs'), config], {
  cwd: root,
  env,
  stdio: 'inherit',
})
child.on('exit', (code) => process.exit(code ?? 0))