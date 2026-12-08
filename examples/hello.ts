// Provider smoke test: proves the model route works end to end on a
// composition. It waits for the openai-adapter plugin to register the
// "openai" provider (both plugins inject only ["llm"], so registration and
// this call would otherwise race), then streams one tiny prompt through the
// gateway and prints the response.
import type { Context } from '@deepseek-ai/cordis'

export const name = 'bvp-hello'
export const inject = ['llm']

const PROVIDER = 'openai'
// Any model the endpoint serves works; override with DSH_BVP_MODEL.
const MODEL = process.env.DSH_BVP_MODEL ?? 'openai/gpt-oss-120b'

async function providerReady(ctx: Context, timeoutMs = 10000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const listed = JSON.stringify(ctx.llm.listProviders?.() ?? [])
      if (listed.includes(PROVIDER)) return true
    } catch {
      // llm service not fully ready yet
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

export async function apply(ctx: Context) {
  const ready = await providerReady(ctx)
  console.log(`[bvp-hello] provider "${PROVIDER}" registered: ${ready}`)
  if (!ready) {
    console.error('[bvp-hello] provider never registered - check the openai-adapter plugin')
    return
  }

  let text = ''
  let reasoning = ''
  let finish: unknown = null
  try {
    for await (const chunk of ctx.llm.stream({
      provider: PROVIDER,
      model: MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply with exactly one word: ready' }] }],
    })) {
      if (chunk.type === 'text-delta') text += chunk.text
      else if (chunk.type === 'reasoning-delta') reasoning += chunk.text
      else if (chunk.type === 'finish') finish = chunk.reason
    }
  } catch (err) {
    console.error('[bvp-hello] stream threw:', (err as Error)?.message ?? err)
    return
  }

  console.log('[bvp-hello] response:', JSON.stringify(text.trim()))
  if (reasoning.trim()) console.log('[bvp-hello] reasoning chars:', reasoning.length)
  console.log('[bvp-hello] finish reason:', JSON.stringify(finish))
}