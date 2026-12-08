// Specialist stage plugin: the goldfish. Each call is a fresh, stateless eye
// seeing only its brief - the task plus the upstream work it references, never
// the earlier conversation. Files it emits are filed into a gVisor sandbox by
// the dispatch elephant. Provides the "specialist" service.
import { SPECIALISTS, callModel } from './models.ts'

export const name = 'bvp-specialist'
export const inject = ['llm']

export function apply(ctx: any) {
  ctx.provide('specialist', async (piece: any, brief: any) => {
    const spec = SPECIALISTS[piece.specialty] ?? SPECIALISTS.infra
    const system =
      `You are the ${piece.specialty} specialist (${spec.strength}). You work with ` +
      'fresh eyes: you are given only your task and the upstream work it references. ' +
      'Do not explore or run anything yourself. When your work includes files, wrap ' +
      'each one exactly as:\n' +
      '=== FILE: <relative/path> ===\n<file contents>\n=== END FILE ===\n' +
      'Those files are written into a sandboxed gVisor workspace and executed, so ' +
      'make any code complete and runnable. Keep prose outside the markers brief.'
    const upstream = (brief?.upstream ?? [])
      .map((u: any) => `[${u.specialty}] ${u.output}`)
      .join('\n\n')
    const user =
      `Task: ${piece.task}` +
      (upstream ? `\n\nUpstream work you can build on:\n${upstream}` : '')
    const output = await callModel(ctx, spec.model, system, user)
    return { id: piece.id, specialty: piece.specialty, model: spec.model, output }
  })
}