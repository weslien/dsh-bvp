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
    // Advisory catalog only; core routing accepts any id passed to the wire.
    return [{ id: DEFAULT_MODEL, name: 'GPT OSS 120b' }]
  }

  async *stream(options: any): AsyncGenerator<any, void, unknown> {
    const key = process.env[this.apiKeyEnv]
    if (!key) {
      throw new LlmError(
        `openai-wire: ${this.apiKeyEnv} is not set in the launch environment`,
        'MISSING_CREDENTIAL',
      )
    }

    // Build the OpenAI messages array from the harness request.
    const messages: Array<{ role: string; content: string }> = []
    if (options.system) messages.push({ role: 'system', content: options.system })
    for (const m of options.messages ?? []) {
      const role = (m as { role?: string }).role ?? 'user'
      const text = extractText((m as { content?: unknown }).content)
      if (!text && role !== 'system') continue // drop empty non-system turns
      messages.push({ role, content: text })
    }

    const res = await fetch(`${this.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        ...attributionHeaders(),
        'content-type': 'application/json',
        accept: 'text/event-stream',
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({ model: options.model, messages, stream: true }),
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