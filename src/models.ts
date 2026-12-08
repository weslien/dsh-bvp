// The BVP model registry: which model serves which part of the loop, matched
// to strengths. The model id passes through the adapter straight to the
// OpenAI wire, so any model your endpoint serves works. Edit this registry to
// match your endpoint's catalog.
export const PROVIDER = 'openai'

// Model tiers: the hardest model takes planning and verification; the
// workhorses take the fast verdict and the writing.
export const STAGE_MODELS = {
  triage: 'thinkingmachines/Inkling-2-Mini', // workhorse: fast, precise verdict
  decompose: 'zai-org/GLM-5.3',             // hardest: plan the breakdown
  verify: 'zai-org/GLM-5.3',                // hardest: rigorous verification
  report: 'Qwen/Qwen4-35B-A3B-FP8',         // workhorse: clear writing
} as const

// Specialist roster: specialty -> model, matched to strengths. The hard
// specialty (backend: engines, complex logic) gets the hardest model; the
// rest are workhorses.
export const SPECIALISTS: Record<string, { model: string; strength: string }> = {
  frontend: { model: 'Qwen/Qwen4-35B-A3B-FP8', strength: 'UI, vision, code' },
  backend: { model: 'zai-org/GLM-5.3', strength: 'complex logic, engines, data' },
  infra: { model: 'Qwen/Qwen4-35B-A3B-FP8', strength: 'general, fast' },
  review: { model: 'thinkingmachines/Inkling-2-Mini', strength: 'precise checks' },
}

// Stream one model call to completion and return the text.
export async function callModel(
  ctx: any,
  model: string,
  system: string,
  user: string,
): Promise<string> {
  let text = ''
  for await (const chunk of ctx.llm.stream({
    provider: PROVIDER,
    model,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
  })) {
    if (chunk.type === 'text-delta') text += chunk.text
  }
  return text.trim()
}

// Pull the first JSON object or array out of a model reply (handles code
// fences and leading prose). Returns null when nothing parses.
export function extractJson(text: string): any {
  const trimmed = text.trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    // fall through to a brace scan
  }
  const start = trimmed.search(/[[{]/)
  if (start < 0) return null
  let depth = 0
  for (let i = start; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') {
      depth--
      if (depth === 0) {
        try {
          return JSON.parse(trimmed.slice(start, i + 1))
        } catch {
          return null
        }
      }
    }
  }
  return null
}