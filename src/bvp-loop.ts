// The BVP loop orchestrator plugin. Injects the stage services that the
// bespoke plugins provide, then runs the request loop live:
//   intake -> triage -> decompose (graph) -> dispatch (elephant runs the graph,
//   goldfish specialists do the work, gVisor sandbox executes it) -> verify ->
//   report. Each stage prints what actually happened, with the model and
//   specialty used.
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

export async function apply(ctx: any) {
  const request =
    process.env.BVP_REQUEST ?? 'build a terminal based tic tac toe game'

  console.log(`${c.bold}dsh-bvp · the request loop, live${c.reset}`)
  console.log(`${c.gray}elephant dispatch · goldfish specialists · gVisor sandbox${c.reset}`)
  console.log('')
  console.log(`${c.cyan}request>${c.reset} ${request}`)
  console.log('')

  if (!(await providerReady(ctx))) {
    console.error(`${c.yellow}provider never registered - check the openai-adapter plugin${c.reset}`)
    return
  }

  // triage
  const triage = await ctx.triage(request)
  console.log(`${c.yellow}triage${c.reset} ${c.gray}model ${triage.model}${c.reset}`)
  console.log(`  verdict ${triage.verdict} — ${triage.reason}`)
  console.log('')
  if (triage.verdict !== 'DISPATCH') {
    console.log(`${c.gray}not dispatching — stopping here.${c.reset}`)
    return
  }

  // decompose -> dependency graph
  const { pieces, model: decomposeModel } = await ctx.decompose(request)
  console.log(`${c.magenta}decompose${c.reset} ${c.gray}model ${decomposeModel}${c.reset} — dependency graph`)
  for (const p of pieces) {
    const deps = p.depends_on?.length ? ` ${c.gray}after ${p.depends_on.join(', ')}${c.reset}` : ''
    console.log(`  ${p.id} → ${c.bold}${p.specialty}${c.reset}: ${p.task}${deps}`)
  }
  console.log('')

  // dispatch: the elephant runs the graph; goldfish specialists get fresh briefs;
  // the gVisor sandbox writes and executes their code.
  console.log(`${c.blue}dispatch${c.reset} ${c.gray}elephant holds the graph, goldfish get fresh briefs${c.reset}`)
  const { results, waves, workspace } = await ctx.dispatch(pieces, (e: any) => {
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

  // verify
  const verify = await ctx.verify(request, results, workspace)
  console.log(`${c.green}verify${c.reset} ${c.gray}model ${verify.model}${c.reset}`)
  console.log(`  ${verify.ok ? '✓ ok' : '✗ issues'} — ${verify.notes}`)
  console.log('')

  // report
  const report = await ctx.report({ request, verdict: triage.verdict, pieces, results, verify, workspace })
  console.log(`${c.cyan}report${c.reset} ${c.gray}model ${report.model}${c.reset}`)
  for (const line of report.text.split('\n')) {
    if (line.trim()) console.log(`  ${line}`)
  }
}