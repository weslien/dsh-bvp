// Triage stage plugin: decides whether a request is actionable work.
// Provides the "triage" service the loop orchestrator injects.
import { STAGE_MODELS, callModel, extractJson } from './models.ts'

export const name = 'bvp-triage'
export const inject = ['llm']

export function apply(ctx: any) {
  ctx.provide('triage', async (request: string) => {
    const model = STAGE_MODELS.triage
    const system =
      'You are the triage stage of a work intake loop. Decide if the request is ' +
      'actionable work. Respond with only JSON: ' +
      '{"verdict":"DISPATCH"|"CLARIFY"|"REJECT","reason":"<one short line>"}'
    const raw = await callModel(ctx, model, system, request)
    const parsed = extractJson(raw)
    return {
      verdict: parsed?.verdict ?? 'DISPATCH',
      reason: parsed?.reason ?? raw.slice(0, 120),
      model,
    }
  })
}