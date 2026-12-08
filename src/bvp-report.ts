// Report stage plugin: summarizes the run in four lines (done / left / owner
// action / where things are). Provides the "report" service.
import { STAGE_MODELS, callModel } from './models.ts'

export const name = 'bvp-report'
export const inject = ['llm']

export function apply(ctx: any) {
  ctx.provide('report', async (data: any) => {
    const model = STAGE_MODELS.report
    const ws = data.workspace
    const sandboxLine = ws?.files?.length
      ? `Sandbox: ${ws.files.length} file(s) written and executed in a gVisor container.\n`
      : ''
    const system =
      'You are the report stage. Summarize the run in exactly four short lines, ' +
      'labelled: Done / Left / Owner action / Where things are. No jargon, no ' +
      'preamble.'
    const user =
      `Request: ${data.request}\n` +
      `Triage: ${data.verdict}\n` +
      `Pieces: ${data.pieces.length}\n` +
      sandboxLine +
      `Verify: ${data.verify.ok ? 'ok' : 'issues'} - ${data.verify.notes}\n\n` +
      `Work:\n${data.results.map((r: any) => `[${r.specialty}] ${r.output.slice(0, 240)}`).join('\n')}`
    const text = await callModel(ctx, model, system, user)
    return { text, model }
  })
}