// Runs a given cordis composition (default ./cordis.yml). Mirrors the cordis
// bin but takes the config path as argv[2], so test compositions don't clobber
// the real cordis.yml.
import { Context } from '@deepseek-ai/cordis'
import { pathToFileURL } from 'node:url'
import Loader from '@deepseek-ai/cordis-plugin-loader'

const configPath = process.argv[2] ?? './cordis.yml'
const ctx = new Context()
ctx.baseUrl = pathToFileURL(process.cwd()).href + '/'
await ctx.plugin(Loader)
await ctx.loader.create({
  name: '@deepseek-ai/cordis-plugin-include',
  config: { path: configPath },
})