// Dispatch: the elephant. It holds the whole dependency graph and every result
// so far. It walks the pieces in dependency order, runs pieces whose
// dependencies are all done in parallel, curates each goldfish brief, files the
// goldfish code into a gVisor sandbox workspace, and executes it there.
// Provides the "dispatch" service.
export const name = 'bvp-dispatch'
export const inject = ['specialist', 'workspace']

const FILE_RE = /=== FILE: (.+?) ===\r?\n([\s\S]*?)=== END FILE ===/g

// Models often wrap file contents in markdown fences inside the markers.
// Strip one leading and one trailing fence; leave everything else untouched.
function stripFences(content: string): string {
  let s = content.trim()
  s = s.replace(/^```[a-zA-Z0-9]*\r?\n/, '')
  s = s.replace(/\r?\n?```$/, '')
  return s
}

function extractFiles(output: string): { path: string; content: string }[] {
  const files: { path: string; content: string }[] = []
  for (const m of output.matchAll(FILE_RE)) {
    files.push({ path: m[1].trim(), content: stripFences(m[2]) })
  }
  return files
}

export function apply(ctx: any) {
  ctx.provide('dispatch', async (pieces: any[], emit?: (e: any) => void) => {
    // Provision the gVisor sandbox. If it is unavailable, keep going text-only.
    let ws: { container: string; dir: string } | null = null
    try {
      ws = await ctx.workspace.start()
      emit?.({ type: 'workspace', status: 'started' })
    } catch (e: any) {
      const reason = String(e?.message ?? e).split('\n')[0]
      emit?.({ type: 'workspace', status: 'unavailable', reason })
    }
    const written: string[] = []

    const results = new Map<string, any>()
    const done = new Set<string>()
    let remaining = [...pieces]
    let wave = 0
    const order: any[] = []

    // The elephant curates the goldfish brief, then files its code.
    const runPiece = async (p: any) => {
      const brief = {
        task: p.task,
        upstream: (p.depends_on ?? [])
          .map((d: string) => results.get(d))
          .filter(Boolean),
      }
      const r = await ctx.specialist(p, brief)
      if (ws) {
        for (const f of extractFiles(r.output)) {
          const rel = ctx.workspace.write(ws.dir, f.path, f.content)
          if (!written.includes(rel)) written.push(rel)
          emit?.({ type: 'file', path: rel, from: r.specialty })
        }
      }
      return r
    }

    while (remaining.length > 0) {
      const ready = remaining.filter((p) =>
        (p.depends_on ?? []).every((d: string) => done.has(d)),
      )

      if (ready.length === 0) {
        // Dependency cycle: finish the rest in listed order so the loop ends.
        emit?.({ type: 'cycle', stuck: remaining.map((p) => p.id) })
        for (const p of remaining) {
          const r = await runPiece(p)
          results.set(r.id, r)
          done.add(r.id)
          order.push(r)
          emit?.({ type: 'result', wave, result: r })
        }
        break
      }

      wave++
      emit?.({
        type: 'wave',
        wave,
        parallel: ready.length > 1,
        pieces: ready.map((p) => ({ id: p.id, specialty: p.specialty })),
      })
      // Independent pieces run in parallel.
      const waveResults = await Promise.all(ready.map((p) => runPiece(p)))
      for (const r of waveResults) {
        results.set(r.id, r)
        done.add(r.id)
        order.push(r)
        emit?.({ type: 'result', wave, result: r })
      }
      for (const p of ready) remaining.splice(remaining.indexOf(p), 1)
    }

    // Execute what the goldfish wrote, inside the gVisor sandbox.
    let exec: { code: number; stdout: string; stderr: string } | null = null
    if (ws) {
      const py = written.filter((f) => f.endsWith('.py'))
      if (py.length > 0) {
        const cmd =
          `python3 -m py_compile ${py.map((f) => `'${f}'`).join(' ')} && echo COMPILE_OK`
        emit?.({ type: 'run', files: py })
        exec = ctx.workspace.exec(ws.container, cmd)
        emit?.({ type: 'run-result', exec })
      }
      ctx.workspace.stop(ws.container, ws.dir)
    }

    return { results: order, waves: wave, workspace: { files: written, exec } }
  })
}