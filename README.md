# dsh-bvp

The BVP request loop as bespoke [DeepSeek Harness](https://www.npmjs.com/package/@deepseek-ai/cordis) plugins.

One request goes in. The loop triages it, decomposes it into a dependency
graph, dispatches pieces to specialist models, executes the code they write in
a gVisor sandbox, verifies the work against the original request, and reports
in four lines.

```
request → triage → decompose → dispatch → verify → report
          verdict    graph     elephant    sandbox   four
                   (waves,    + goldfish   evidence  lines
                    goldfish)
```

## Lineage

Four ideas compose this repo. Each has its own origin.

**DeepSeek Harness (dsh) and cordis.** The plugin host. Every loop stage is a
cordis plugin that provides a named service (`triage`, `decompose`,
`dispatch`, ...). `cordis.yml` is the composition: the LLM service, one
provider adapter, and one plugin per stage. `run-composition.mjs` loads it.
There is no build step; `tsx` runs the TypeScript directly.

**The BVP loop.** A process-first operating pattern for AI work teams: a
single point of contact takes every request, work moves through fixed stages,
and nothing is reported done without verification. This repo reduces that loop
to its moving parts. A request never skips a stage.

**Elephant-goldfish.** The dispatch pattern. The *elephant* is a strong model
call that holds the whole dependency graph and every result so far. It walks
the graph in topological order and runs independent pieces in parallel waves.
For each piece, the elephant curates a brief: the task plus the upstream work
the piece builds on. The *goldfish* is the specialist call that receives that
brief. Every goldfish sees fresh eyes — only its brief, never the earlier
conversation. Statelessness is the point: no drift, no accumulated context, no
cross-contamination between pieces.

**gVisor (runsc).** Goldfish code is untrusted by design. The workspace bridge
runs a [gVisor](https://gvisor.dev) container through podman, mounts a temp
workspace at `/workspace`, files the code the goldfish emitted into it, and
compiles and executes it there. Host safety never depends on model output. If
podman or runsc is missing, the loop degrades to text-only instead of failing.

## Stages

| Stage | Plugin | Default model tier | Job |
|---|---|---|---|
| triage | `bvp-triage` | fast verdict model | Actionable work? `DISPATCH` / `CLARIFY` / `REJECT` |
| decompose | `bvp-decompose` | hardest model | Break the request into a dependency graph |
| dispatch | `bvp-dispatch` | — | The elephant: topological waves, parallel pieces, curated briefs |
| specialist | `bvp-specialist` | per specialty | The goldfish: one brief, fresh eyes, emits `FILE` markers |
| workspace | `bvp-workspace` | — | The gVisor bridge: write, compile, execute, clean up |
| verify | `bvp-verify` | hardest model | Does the work satisfy the request? Sandbox evidence counts |
| report | `bvp-report` | writing model | Four lines: Done / Left / Owner action / Where things are |

Model assignments live in `src/models.ts`. Model ids pass through the adapter
straight to the wire, so any model your endpoint serves works.

## Provider adapter

`src/openai-adapter.ts` registers any OpenAI-wire model gateway as a
first-class provider on the harness LLM service (`ctx.llm`). The stock
DeepSeek adapter speaks the Messages wire; most other gateways speak OpenAI
chat-completions. This adapter translates: harness messages become an OpenAI
SSE request, and streaming deltas come back to the harness. The API key is
read from an environment variable and never written to disk. The endpoint
defaults to `https://api.openai.com/v1`; point `OPENAI_BASE_URL` at your own
gateway.

## Quick start

Requirements:

- Node.js 20 or newer
- An OpenAI-wire model endpoint and API key (defaults to OpenAI proper)
- Optional, for the sandbox: podman, gVisor (`runsc`), and passwordless sudo
  for podman

```bash
npm install
cp .env.example .env.local    # fill in your key
set -a; . ./.env.local; set +a

npm run hello                 # smoke test: one prompt through the provider
npm start                     # the full loop
```

Run a different request:

```bash
BVP_REQUEST="write a python cli that counts words in a text file" npm start
```

Or link the CLI and use it as a command:

```bash
npm link                 # once: puts dsh-bvp on your PATH
dsh-bvp                  # console mode, default request
dsh-bvp "build a snake game"
dsh-bvp --web            # web dashboard, requests submitted on the page
```

## Web dashboard

`dsh-bvp --web` serves a live dashboard on localhost (default port 4173,
`--port` to change). Type a request on the page and press run: the loop runs
in the same process and every stage event streams to the page over SSE —
triage verdict, dependency graph, waves, files written, sandbox results,
verify, and the report. A refresh replays the latest run. One run at a time;
a second request while a run is in flight gets a 409. The server binds to
127.0.0.1 only — it is a local tool, not a service.

## Sandbox notes

The workspace bridge (`src/bvp-workspace.ts`):

- Runs `sudo podman run --runtime=runsc` with a temp directory mounted at
  `/workspace`.
- Files goldfish code from `=== FILE: path ===` markers into the workspace.
  It strips path traversal and quote characters first.
- Compiles Python with `py_compile` inside the sandbox. The result becomes
  verify evidence.
- Cleans up on normal exit and on SIGINT/SIGTERM, even when the run is killed
  mid-flight.
- If the runtime is missing, `start()` throws and dispatch continues
  text-only. The loop never hard-fails on a missing sandbox.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | — (required) | API key for the endpoint |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-wire endpoint |
| `BVP_REQUEST` | `build a terminal based tic tac toe game` | The request the loop runs |
| `BVP_RUNSC` | `/usr/local/bin/runsc` | gVisor runtime path |
| `BVP_WORKSPACE_IMAGE` | `docker.io/library/python:3.12-alpine` | Sandbox base image |
| `BVP_WEB_PORT` | `4173` | dashboard port (web mode) |
| `DSH_BVP_MODEL` | `openai/gpt-oss-120b` | Model for the hello smoke test |

## Repository layout

```
cordis.yml             the composition: LLM service + adapter + one plugin per stage
web.yml                the loop + dashboard composition (web mode)
run-composition.mjs    runner: loads a composition by path (default ./cordis.yml)
src/
  openai-adapter.ts    OpenAI-wire provider adapter for ctx.llm
  models.ts            model registry: stage to model, specialist roster
  bvp-triage.ts        triage stage
  bvp-decompose.ts     decompose stage
  bvp-dispatch.ts      dispatch: the elephant
  bvp-specialist.ts    specialist: the goldfish
  bvp-workspace.ts     workspace: the gVisor bridge
  bvp-verify.ts        verify stage
  bvp-report.ts        report stage
  bvp-loop.ts          orchestrator: runs the loop live
  bvp-web.ts           web dashboard: SSE live view, localhost only
examples/
  hello.ts             provider smoke test
  hello.yml            smoke-test composition
bin/
  dsh-bvp.mjs          CLI entry: dsh-bvp [--web] [--port N] [request]
```

## Status

Demo-grade, and honest about it:

- The harness packages are release candidates (`0.2.2-rc.5`).
- The loop ran end to end against an OpenAI-wire gateway: triage, decompose,
  parallel waves, sandbox compile, verify, report.
- Bespoke by design: one plugin per stage, no framework under cordis.
- The web dashboard streams the same loop over SSE; console mode is unchanged.

## License

MIT. See [LICENSE](LICENSE).