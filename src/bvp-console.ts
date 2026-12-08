// Console runner plugin: runs the loop once on load. Only the standalone
// cordis.yml composition loads this plugin; a dsh profile loads bvp-tool
// instead, which exposes the same loop as a model-callable tool.
export const name = 'bvp-console'
export const inject = ['bvpLoop']

export async function apply(ctx: any) {
  await ctx.bvpLoop.run(
    process.env.BVP_REQUEST ?? 'build a terminal based tic tac toe game',
  )
}