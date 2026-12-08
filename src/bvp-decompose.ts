// Decompose stage plugin: breaks a request into a dependency graph of work
// pieces. Each piece names the ids it depends on, so the dispatch elephant can
// run independent pieces in parallel and feed dependents their upstream output.
// Provides the "decompose" service.
import { STAGE_MODELS, SPECIALISTS, callModel, extractJson } from './models.ts'

export const name = 'bvp-decompose'
export const inject = ['llm']

export function apply(ctx: any) {
  ctx.provide('decompose', async (request: string) => {
    const model = STAGE_MODELS.decompose
    const specialties = Object.keys(SPECIALISTS).join(', ')
    const system =
      'You are the decompose stage. Break the request into a dependency graph of ' +
      'work pieces for specialists. Each piece is JSON: ' +
      '{"id":"p1","specialty":"<specialty>","task":"<what to do>","depends_on":["<ids>"]}. ' +
      'A piece that builds on another lists those ids in depends_on; pieces with no ' +
      'shared dependency can run in parallel. Keep the graph small and honest. ' +
      `Specialties: ${specialties}. Respond with only a JSON array.`
    const raw = await callModel(ctx, model, system, request)
    const parsed = extractJson(raw)
    let pieces = Array.isArray(parsed) ? parsed : null
    if (!pieces || pieces.length === 0) {
      pieces = [{ id: 'p1', specialty: 'infra', task: request, depends_on: [] }]
    }
    // Normalize depends_on to an array of known, non-self ids.
    const ids = new Set(pieces.map((p: any) => p.id))
    for (const p of pieces) {
      p.depends_on = Array.isArray(p.depends_on)
        ? p.depends_on.filter(
            (d: any) => typeof d === 'string' && ids.has(d) && d !== p.id,
          )
        : []
    }
    return { pieces, model }
  })
}