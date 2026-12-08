// The bvp tool: registers the full request loop as a model-callable tool on
// the harness tool runtime, so the dsh Web UI chat agent can run it. The loop
// runs inside the tool call; the report comes back as the tool result.
// Loaded into a dsh profile through patches/bvp-web.yml (dist/bvp-tool.js).
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'bvp-tool'
export const inject = ['tools', 'bvpLoop']

export function apply(ctx: any) {
  ctx.tools.register(
    defineTool({
      name: 'bvp',
      description:
        'Run the BVP request loop end to end: triage the request, decompose it ' +
        'into a dependency graph, dispatch pieces to specialist models, execute ' +
        'generated code in a gVisor sandbox, verify the work against the request, ' +
        'and report in four lines. Use for complete build requests. One run takes ' +
        'one to several minutes.',
      parameters: {
        request: {
          type: 'string',
          required: true,
          description: 'The full request to run through the loop',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args: any, value: string) => [{ type: 'text', text: value }],
      },
      async execute(args: { request: string }) {
        return format(await ctx.bvpLoop.run(args.request))
      },
    }),
  )
  console.log('[bvp-tool] the bvp tool is registered')
}

// Turn the loop result into the text the chat agent sees.
function format(r: any): string {
  if (!r || r.ok !== true) {
    if (r?.stopped === 'triage') {
      return `Not dispatched — verdict ${r.verdict}: ${r.reason}`
    }
    return `The loop stopped before completing: ${r?.message ?? r?.reason ?? 'unknown reason'}`
  }
  const verify = r.verify?.ok
    ? 'Verified against the request.'
    : `Verify found issues: ${r.verify?.notes ?? 'unknown'}`
  const files = r.files?.length ? ` Files: ${r.files.join(', ')}.` : ''
  return `${r.report?.text ?? '(no report)'}\n\n${verify}${files}`
}