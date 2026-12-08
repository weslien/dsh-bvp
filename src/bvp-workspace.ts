// Workspace bridge: the elephant's sandbox. Runs a gVisor (runsc) container
// through podman, mounts a host workspace directory at /workspace, files the
// goldfish code into it, and executes commands inside the sandbox. Provides the
// "workspace" service. Degrades gracefully: if the runtime is missing, start()
// throws and dispatch continues without a sandbox.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

const RUNSC = process.env.BVP_RUNSC ?? '/usr/local/bin/runsc'
const IMAGE =
  process.env.BVP_WORKSPACE_IMAGE ?? 'docker.io/library/python:3.12-alpine'

function podman(args: string[], timeout = 120000): string {
  return execFileSync('sudo', ['podman', ...args], { encoding: 'utf8', timeout })
}

// Track live sandboxes so a killed run (SIGINT/SIGTERM) still cleans up
// instead of leaking a container and a workspace directory.
const active = new Set<{ container: string; dir: string }>()
let cleanupHooked = false

// Remove one sandbox: the container, then its directory (sudo, because the
// sandbox runs as root and can leave root-owned files such as __pycache__).
function drop(container: string, dir: string): void {
  try {
    execFileSync('sudo', ['podman', 'rm', '-f', container], { timeout: 20000 })
  } catch {
    /* already gone */
  }
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    try {
      execFileSync('sudo', ['rm', '-rf', dir], { timeout: 20000 })
    } catch {
      /* best effort */
    }
  }
}

function hookCleanup(): void {
  if (cleanupHooked) return
  cleanupHooked = true
  const sweep = (code: number) => {
    for (const ws of active) drop(ws.container, ws.dir)
    active.clear()
    process.exit(code)
  }
  process.on('SIGINT', () => sweep(130))
  process.on('SIGTERM', () => sweep(143))
}

export const name = 'bvp-workspace'

export function apply(ctx: any) {
  hookCleanup()
  ctx.provide('workspace', {
    async start(): Promise<{ container: string; dir: string }> {
      const dir = join(
        '/tmp',
        `bvp-ws-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      )
      mkdirSync(dir, { recursive: true })
      const container = podman([
        'run',
        '-d',
        `--runtime=${RUNSC}`,
        '-v',
        `${dir}:/workspace`,
        IMAGE,
        'sleep',
        '3600',
      ]).trim()
      const ws = { container, dir }
      active.add(ws)
      return ws
    },

    write(dir: string, relpath: string, content: string): string {
      // Keep writes inside the workspace; strip traversal and quote characters.
      const clean = relpath
        .replace(/^\/+/, '')
        .replace(/\.\./g, '_')
        .replace(/['"]/g, '')
        .trim()
      const full = join(dir, clean)
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, content)
      return clean
    },

    exec(
      container: string,
      cmd: string,
    ): { code: number; stdout: string; stderr: string } {
      try {
        const stdout = podman(
          ['exec', '-w', '/workspace', container, 'sh', '-c', cmd],
          90000,
        )
        return { code: 0, stdout, stderr: '' }
      } catch (e: any) {
        return {
          code: typeof e.status === 'number' ? e.status : 1,
          stdout: e.stdout ?? '',
          stderr: e.stderr ?? String(e.message ?? e),
        }
      }
    },

    stop(container: string, dir: string): void {
      drop(container, dir)
      for (const ws of active) {
        if (ws.container === container) active.delete(ws)
      }
    },
  })
}