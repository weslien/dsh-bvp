// The BVP loop orchestrator plugin. Injects the stage services that the
// bespoke plugins provide, then runs the request loop live:
//   intake -> triage -> decompose (graph) -> dispatch (elephant runs the graph,
//   goldfish specialists do the work, gVisor sandbox executes it) -> verify ->
//   report. Each stage prints what actually happened, with the model and
//   specialty used.
//
// The loop body is exposed as the "bvpLoop" service (run). Two surfaces load
// it: the standalone cordis.yml composition runs it once on load through the
// bvp-console plugin, and a dsh profile exposes it as the model-callable "bvp"
// tool through bvp-tool. run() also emits every step to onBvpEvent listeners —
// an extension point for UIs; the dsh tool result carries the report.
import { PROVIDER } from './models.ts'

export const name = 'bvp-loop'
export const inject = ['llm', 'triage', 'decompose', 'dispatch', 'verify', 'report']

const c = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  gray: '\x1b[90m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  magenta: '\x1b[35m',
  blue: '\x1b[34m',
}

// Wait until the openai-adapter plugin has registered the provider route.
async function providerReady(ctx: any, timeoutMs = 10000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (JSON.stringify(ctx.llm.listProviders?.() ?? []).includes(PROVIDER)) return true
    } catch {
      // llm service not ready yet
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

// --- Event plumbing --------------------------------------------------------
// An extension point for UIs. The console run has no listeners and prints
// only; a future surface can subscribe via onBvpEvent and forward every event.
export type BvpEvent = { type: string; [k: string]: any }

const listeners: Array<(e: BvpEvent) => void> = []

export function onBvpEvent(fn: (e: BvpEvent) => void): void {
  listeners.push(fn)
}

function emit(e: BvpEvent): void {
  for (const fn of listeners) {
    try {
      fn(e)
    } catch {
      // a broken listener must not kill the loop
    }
  }
}

// ---------------------------------------------------------------------------

export type RunResult =
  | {
      ok: true
      verdict: string
      pieces: any[]
      waves: number
      verify: any
      report: any
      files: string[]
    }
  | {
      ok: false
      stopped: 'provider' | 'triage' | 'error'
      verdict?: string
      reason?: string
      message?: string
    }

export async function apply(ctx: any) {
  // run() is the whole loop for one request and returns a result object the
  // caller can format (the dsh tool) or ignore (the console runner).
  const run = async (request: string): Promise<RunResult> => {
    try {
      emit({ type: 'run-start', request })
      console.log(`${c.bold}dsh-bvp · the request loop, live${c.reset}`)
      console.log(`${c.gray}elephant dispatch · goldfish specialists · gVisor sandbox${c.reset}`)
      console.log('')
      console.log(`${c.cyan}request>${c.reset} ${request}`)
      console.log('')

      if (!(await providerReady(ctx))) {
        console.error(`${c.yellow}provider never registered - check the openai-adapter plugin${c.reset}`)
        emit({ type: 'run-error', message: 'provider never registered' })
        return { ok: false, stopped: 'provider', reason: 'provider never registered' }
      }

      // triage
      const triage = await ctx.triage(request)
      console.log(`${c.yellow}triage${c.reset} ${c.gray}model ${triage.model}${c.reset}`)
      console.log(`  verdict ${triage.verdict} — ${triage.reason}`)
      console.log('')
      emit({ type: 'triage', verdict: triage.verdict, reason: triage.reason, model: triage.model })
      if (triage.verdict !== 'DISPATCH') {
        console.log(`${c.gray}not dispatching — stopping here.${c.reset}`)
        return { ok: false, stopped: 'triage', verdict: triage.verdict, reason: triage.reason }
      }

      // decompose -> dependency graph
      const { pieces, model: decomposeModel } = await ctx.decompose(request)
      console.log(`${c.magenta}decompose${c.reset} ${c.gray}model ${decomposeModel}${c.reset} — dependency graph`)
      for (const p of pieces) {
        const deps = p.depends_on?.length ? ` ${c.gray}after ${p.depends_on.join(', ')}${c.reset}` : ''
        console.log(`  ${p.id} → ${c.bold}${p.specialty}${c.reset}: ${p.task}${deps}`)
      }
      console.log('')
      emit({ type: 'decompose', model: decomposeModel, pieces })

      // dispatch: the elephant runs the graph; goldfish specialists get fresh
      // briefs; the gVisor sandbox writes and executes their code.
      console.log(`${c.blue}dispatch${c.reset} ${c.gray}elephant holds the graph, goldfish get fresh briefs${c.reset}`)
      const { results, waves, workspace } = await ctx.dispatch(pieces, (e: any) => {
        emit(e) // forward every dispatch event to the listeners (extension point)
        if (e.type === 'workspace') {
          console.log(
            e.status === 'started'
              ? `  ${c.gray}sandbox: gVisor container up${c.reset}`
              : `  ${c.yellow}sandbox unavailable (${e.reason}) — text only${c.reset}`,
          )
        } else if (e.type === 'wave') {
          const who = e.pieces.map((p: any) => p.id).join(', ')
          const tag = e.parallel ? `parallel · ${who}` : who
          console.log(`  ${c.gray}wave ${e.wave}${c.reset} ${tag}`)
        } else if (e.type === 'file') {
          console.log(`    ${c.gray}→ wrote ${e.path} ${c.gray}(from ${e.from})${c.reset}`)
        } else if (e.type === 'result') {
          const r = e.result
          const flat = r.output.replace(/\s+/g, ' ').trim()
          const preview = flat.length > 90 ? `${flat.slice(0, 90)}…` : flat
          console.log(`    ${c.bold}${r.specialty}${c.reset} ${c.gray}${r.model}${c.reset}`)
          console.log(`      ${c.gray}${preview}${c.reset}`)
        } else if (e.type === 'run') {
          console.log(`  ${c.gray}sandbox: executing ${e.files.join(', ')} in gVisor${c.reset}`)
        } else if (e.type === 'run-result') {
          const ok = e.exec.stdout.includes('COMPILE_OK')
          console.log(
            ok
              ? `  ${c.green}sandbox: compiled OK in gVisor${c.reset}`
              : `  ${c.yellow}sandbox: run exited ${e.exec.code}${c.reset}`,
          )
        } else if (e.type === 'cycle') {
          console.log(`  ${c.yellow}dependency cycle at ${e.stuck.join(', ')} — running in order${c.reset}`)
        }
      })
      console.log(`  ${c.gray}${waves} wave(s), ${results.length} piece(s) done${c.reset}`)
      console.log('')
      emit({ type: 'waves-done', waves, pieces: results.length })

      // verify
      const verify = await ctx.verify(request, results, workspace)
      console.log(`${c.green}verify${c.reset} ${c.gray}model ${verify.model}${c.reset}`)
      console.log(`  ${verify.ok ? '✓ ok' : '✗ issues'} — ${verify.notes}`)
      console.log('')
      emit({ type: 'verify', ok: verify.ok, notes: verify.notes, model: verify.model })

      // report
      const report = await ctx.report({ request, verdict: triage.verdict, pieces, results, verify, workspace })
      console.log(`${c.cyan}report${c.reset} ${c.gray}model ${report.model}${c.reset}`)
      for (const line of report.text.split('\n')) {
        if (line.trim()) console.log(`  ${line}`)
      }
      emit({ type: 'report', model: report.model, text: report.text })

      return {
        ok: true,
        verdict: triage.verdict,
        pieces,
        waves,
        verify,
        report,
        files: workspace?.files ?? [],
      }
    } catch (err: any) {
      const message = String(err?.message ?? err).split('\n')[0]
      console.error(`${c.yellow}loop error: ${message}${c.reset}`)
      emit({ type: 'run-error', message })
      return { ok: false, stopped: 'error', message }
    } finally {
      emit({ type: 'run-done' })
    }
  }

  // The dsh tool plugin injects this service; the console plugin runs it.
  ctx.provide('bvpLoop', { run })
}