// Bespoke DeepSeek Harness provider adapter for OpenAI-wire gateways.
//
// Many model gateways speak the OpenAI chat-completions wire, not DeepSeek's
// Messages wire, so the stock dsh-llm-deepseek adapter cannot reach them.
// This plugin registers an OpenAI-wire endpoint as a first-class provider
// route on the harness LLM service (ctx.llm), speaking OpenAI SSE. The model
// id is passed straight through to the wire, so any model the endpoint serves
// works.
//
// This is one of the bespoke plugins for the BVP loop: the provider the
// loop's triage / decompose / verify stages stream through.
import { LlmAdapter, LlmError, attributionHeaders } from '@deepseek-ai/dsh-llm'
import type { Context } from '@deepseek-ai/cordis'
import { STAGE_MODELS, SPECIALISTS } from './models.ts'

export const name = 'llm-openai'
export const inject = ['llm']

export const PROVIDER = 'openai'
export const DEFAULT_BASE_URL = 'https://api.openai.com/v1'
export const DEFAULT_MODEL = 'gpt-oss-120b'

// Pull the visible text out of a harness message content (string or blocks).
function extractText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    let out = ''
    for (const block of content) {
      if (block && typeof block === 'object' && (block as { type?: string }).type === 'text') {
        out += (block as { text?: string }).text ?? ''
      }
    }
    return out
  }
  return ''
}

class OpenAIWireAdapter extends LlmAdapter {
  private readonly baseURL: string
  private readonly apiKeyEnv: string

  constructor(opts: { baseURL?: string; apiKeyEnv?: string }) {
    super()
    this.baseURL = (opts.baseURL ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.apiKeyEnv = opts.apiKeyEnv ?? 'OPENAI_API_KEY'
  }

  providerInfo(provider: string) {
    return { id: provider, name: 'openai' }
  }

  async listModels(_provider: string) {
    // Advisory catalog: the route default plus every model the registry
    // names, so the harness UI model menu shows real choices. The ids pass
    // straight through to the wire; edit src/models.ts to match your
    // endpoint's catalog. Each entry must carry the provider route id.
    const ids = new Set<string>([
      DEFAULT_MODEL,
      ...Object.values(STAGE_MODELS),
      ...Object.values(SPECIALISTS).map((s) => s.model),
    ])
    return [...ids].map((id) => ({
      provider: PROVIDER,
      id,
      name: id.split('/').pop() ?? id,
      description: 'OpenAI-wire route — the model id passes straight to the endpoint',
      inputModalities: ['text'] as ('text' | 'image')[],
    }))
  }

  async *stream(options: any): AsyncGenerator<any, void, unknown> {
    const key = process.env[this.apiKeyEnv]
    if (!key) {
      throw new LlmError(
        `openai-wire: ${this.apiKeyEnv} is not set in the launch environment`,
        'MISSING_CREDENTIAL',
      )
    }

    // Build the OpenAI messages array from the harness request. The harness
    // speaks its own block format; the wire needs the OpenAI shapes:
    // assistant tool-call blocks -> tool_calls, tool results -> role "tool"
    // messages keyed by tool_call_id.
    const messages: Array<Record<string, unknown>> = []
    if (options.system) messages.push({ role: 'system', content: options.system })
    for (const m of options.messages ?? []) {
      const role = (m as { role?: string }).role ?? 'user'
      const content = (m as { content?: unknown }).content
      const blocks: any[] = Array.isArray(content) ? content : [{ type: 'text', text: content }]
      if (role === 'assistant') {
        const text = extractText(content)
        const toolCalls = blocks
          .filter((b) => b && typeof b === 'object' && (b as any).type === 'tool-call')
          .map((b: any) => ({
            id: typeof b.id === 'string' ? b.id : `call-${Math.random().toString(36).slice(2, 10)}`,
            type: 'function',
            function: {
              name: typeof b.name === 'string' ? b.name : '',
              arguments:
                typeof b.arguments === 'string' ? b.arguments : JSON.stringify(b.arguments ?? {}),
            },
          }))
        if (!text && toolCalls.length === 0) continue // drop empty assistant turns
        const msg: Record<string, unknown> = { role: 'assistant', content: text || null }
        if (toolCalls.length > 0) msg.tool_calls = toolCalls
        messages.push(msg)
      } else if (role === 'tool') {
        const text = extractText(content)
        messages.push({
          role: 'tool',
          tool_call_id: (m as { toolCallId?: string }).toolCallId,
          content: text,
        })
      } else {
        const text = extractText(content)
        if (!text) continue // drop empty non-system turns
        messages.push({ role, content: text })
      }
    }

    // Tool definitions ride along as OpenAI function tools. The harness hands
    // them over as {name, description, parameters(JSON schema)}; without this
    // the endpoint never sees the tools and models role-play calls as text.
    const wireTools = Array.isArray(options.tools)
      ? options.tools.map((tool: any) => ({
          type: 'function',
          function: {
            name: tool.name,
            ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
            parameters: tool.parameters ?? { type: 'object', properties: {} },
          },
        }))
      : []

    const res = await fetch(`${this.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        ...attributionHeaders(),
        'content-type': 'application/json',
        accept: 'text/event-stream',
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: options.model,
        messages,
        stream: true,
        ...(wireTools.length > 0 ? { tools: wireTools } : {}),
        ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      }),
      signal: options.signal,
    })

    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new LlmError(`HTTP ${res.status} from the model endpoint: ${body.slice(0, 300)}`, `HTTP_${res.status}`)
    }
    if (!res.body) {
      throw new LlmError('openai-wire: empty response body', 'TRANSPORT')
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let yieldedFinish = false
    // OpenAI streams tool calls as per-index fragments (id and name on the
    // first fragment, arguments split across the rest). The harness expects
    // tool-call-delta chunks — id, optional name, argumentsDelta — and
    // assembles them into tool-call blocks itself.
    const toolCalls: Record<number, { id: string; name?: string }> = {}

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') {
          if (!yieldedFinish) {
            yield { type: 'finish', reason: { kind: 'stop' } }
            yieldedFinish = true
          }
          continue
        }
        let json: any
        try {
          json = JSON.parse(data)
        } catch {
          continue // skip keep-alives / malformed lines
        }
        const choice = json.choices?.[0]
        const delta = choice?.delta
        if (typeof delta?.content === 'string' && delta.content.length > 0) {
          yield { type: 'text-delta', index: 0, text: delta.content }
        }
        if (typeof delta?.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
          yield { type: 'reasoning-delta', index: 1, text: delta.reasoning_content }
        }
        for (const tc of Array.isArray(delta?.tool_calls) ? delta.tool_calls : []) {
          if (!tc || typeof tc !== 'object') continue
          const idx = typeof (tc as any).index === 'number' ? (tc as any).index : 0
          const fn = ((tc as any).function ?? {}) as { name?: unknown; arguments?: unknown }
          const entry = toolCalls[idx] ?? {
            id: typeof (tc as any).id === 'string' ? (tc as any).id : `call-${idx}`,
          }
          if (typeof (tc as any).id === 'string') entry.id = (tc as any).id
          if (typeof fn.name === 'string') entry.name = fn.name
          toolCalls[idx] = entry
          yield {
            type: 'tool-call-delta',
            index: idx,
            id: entry.id,
            ...(entry.name !== undefined ? { name: entry.name } : {}),
            argumentsDelta: typeof fn.arguments === 'string' ? fn.arguments : '',
          }
        }
        if (choice?.finish_reason) {
          if (!yieldedFinish) {
            const kind = choice.finish_reason === 'length' ? 'max-tokens' : 'stop'
            yield { type: 'finish', reason: { kind } }
            yieldedFinish = true
          }
        }
      }
    }

    if (!yieldedFinish) {
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

export function apply(ctx: Context, config?: any) {
  const baseURL =
    config?.baseURL ?? process.env.OPENAI_BASE_URL ?? DEFAULT_BASE_URL
  const apiKeyEnv = config?.apiKeyEnv ?? 'OPENAI_API_KEY'
  const adapter = new OpenAIWireAdapter({ baseURL, apiKeyEnv })
  ctx.llm.registerAdapter([PROVIDER], adapter)
}