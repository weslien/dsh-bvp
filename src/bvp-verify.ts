// Verify stage plugin: checks whether the specialists' work satisfies the
// request, including whether it actually executed in the gVisor sandbox.
// Provides the "verify" service.
import { STAGE_MODELS, callModel, extractJson } from './models.ts'

export const name = 'bvp-verify'
export const inject = ['llm']

export function apply(ctx: any) {
  ctx.provide('verify', async (request: string, results: any[], ws?: any) => {
    const model = STAGE_MODELS.verify
    const work = results.map((r) => `[${r.specialty}]\n${r.output}`).join('\n\n')
    let sandbox = ''
    if (ws?.files?.length) {
      const ran =
        ws.exec && ws.exec.stdout?.includes('COMPILE_OK')
          ? 'the Python compiled cleanly in the sandbox'
          : ws.exec
            ? `the sandbox run exited ${ws.exec.code}`
            : 'not executed'
      sandbox = `\n\nSandbox (gVisor): wrote [${ws.files.join(', ')}]; ${ran}.`
    }
    const system =
      'You are the verify stage. Check whether the work satisfies the request. ' +
      'Respond with only JSON: {"ok":true|false,"notes":"<one short line>"}'
    const raw = await callModel(
      ctx,
      model,
      system,
      `Request: ${request}\n\nWork:\n${work}${sandbox}`,
    )
    const parsed = extractJson(raw)
    return {
      ok: parsed?.ok ?? false,
      notes: parsed?.notes ?? raw.slice(0, 120),
      model,
    }
  })
}