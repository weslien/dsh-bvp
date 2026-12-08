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
`dispatch`, ...). `cordis.yml` is the console composition: the LLM service,
one provider adapter, one plugin per stage, and a runner that fires the loop
once on load. `run-composition.mjs` loads it with `tsx` — no build step for
the terminal. The stock Web UI mode loads compiled bundles through
`patches/bvp-web.yml` instead (see below).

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
SSE request, and streaming deltas come back — text, reasoning, and native
tool calls. Tool definitions ride along on every request, so chat agents in
the dsh UI can call the `bvp` tool like any built-in. The adapter also serves
the model catalog the UI's model menu lists: the route default plus every
model the registry names. The API key is read from an environment variable
and never written to disk. The endpoint defaults to `https://api.openai.com/v1`;
point `OPENAI_BASE_URL` at your own gateway.

## Quick start

Requirements:

- Node.js 20 or newer (Node 24.9+ for the stock Web UI — `.nvmrc` pins 24)
- An OpenAI-wire model endpoint and API key (defaults to OpenAI proper)
- Optional, for the stock Web UI: the dsh CLI (`make deps-dsh`)
- Optional, for the sandbox: podman, gVisor (`runsc`), and passwordless sudo
  for podman (Linux only; the loop degrades to text-only without it)

```bash
nvm use                        # Node 24 from .nvmrc; the Web UI needs 24.9+
make setup                     # npm install + environment check
cp .env.example .env.local    # fill in your key
set -a; . ./.env.local; set +a

make hello                     # smoke test: one prompt through the provider
make console                   # the full loop in the terminal
make web                       # the stock dsh Web UI with the bvp tool
```

Run a different request:

```bash
BVP_REQUEST="write a python cli that counts words in a text file" npm start
```

Or link the CLI and use it as a command:

```bash
npm link                              # once: puts dsh-bvp on your PATH
dsh-bvp                               # console mode, default request
dsh-bvp "build a snake game"          # console mode, your request
dsh-bvp --web                         # stock dsh Web UI, bvp tool loaded
dsh-bvp --web --port 3080 --no-open   # port, no browser auto-open
```

The CLI reads `.env.local` from the repo root when the shell has not set the
variables itself.

## The stock dsh Web UI

`dsh-bvp --web` launches the stock DeepSeek Harness Web UI (`dsh web`) with
`patches/bvp-web.yml` — an overlay that inserts the compiled BVP plugins into
the web profile. No dashboard code of our own: the UI, sessions, model menu,
and agent runtime are all stock dsh.

What the overlay adds:

- `bvp` — a model-callable tool. Ask the chat agent to "use the bvp tool to
  build X" and it runs the full loop inside the tool call: triage, graph,
  waves, gVisor sandbox, verify, and the four-line report come back as the
  tool result.
- The OpenAI-wire provider adapter, so the agent's model menu lists your
  endpoint's models and you can steer the session with any of them.

`make web` builds the bundle (`scripts/build.mjs`, esbuild) and starts the UI.
The CLI builds on demand too. Default port 3080 (`--port`), localhost only,
token in the launch URL.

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

## Steelcage dev container

`steelcage/` bakes a Steelcage v0.18.0 dev environment into one container
image: `steel-serve`, the starter agent, and python3, with the runtime flag
set proven on kernel 6.8 + podman. Each session runs in its own KVM
microVM under Steelcage's jail (userns, pivot_root, uid mapping) — warm
forks, accumulating state, millisecond resumes.

The image is published multi-arch (amd64 + arm64) at
`ghcr.io/weslien/steelcage-dev:0.18.0` — PRIVATE, because the image carries
the vendor's binary and redistribution rights are not ours. With registry
access (a one-time PAT login inside the runtime, see `steelcage/README.md`),
`make steelcage-run` pulls when missing and serves on 127.0.0.1:8080
(`PORT=` to override). Without access, build from the vendor deb (dev path).

It is standalone: the loop's sandbox is the gVisor bridge above. The image
cannot bake `/dev/kvm` or the userns sysctl — on a Mac those come from a
Lima VM (vz + nested virtualization). The full flag matrix and the
one-line Mac command live in `steelcage/README.md`.

```bash
make steelcage-run              # pull the published image and serve
make steelcage-image            # dev path: build locally (fetch the deb first)
```

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | — (required) | API key for the endpoint |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-wire endpoint |
| `BVP_REQUEST` | `build a terminal based tic tac toe game` | The request the loop runs |
| `BVP_RUNSC` | `/usr/local/bin/runsc` | gVisor runtime path |
| `BVP_WORKSPACE_IMAGE` | `docker.io/library/python:3.12-alpine` | Sandbox base image |
| `DSH_BVP_MODEL` | `openai/gpt-oss-120b` | Model for the hello smoke test |

## Repository layout

```
cordis.yml             console composition: LLM service + adapter + stages + console runner
.nvmrc                 Node 24 for nvm; the dsh Web UI needs 24.9+
run-composition.mjs    runner: loads a composition by path (default ./cordis.yml)
Makefile               setup, check, build, web, console, hello, clean
src/
  openai-adapter.ts    OpenAI-wire provider adapter for ctx.llm (tools included)
  models.ts            model registry: stage to model, specialist roster
  bvp-triage.ts        triage stage
  bvp-decompose.ts     decompose stage
  bvp-dispatch.ts      dispatch: the elephant
  bvp-specialist.ts    specialist: the goldfish
  bvp-workspace.ts     workspace: the gVisor bridge
  bvp-verify.ts        verify stage
  bvp-report.ts        report stage
  bvp-loop.ts          orchestrator: the loop as a bvpLoop service
  bvp-console.ts       console runner: fires the loop once on load
  bvp-tool.ts          the bvp tool for dsh profiles (model-callable)
patches/
  bvp-web.yml          dsh Web UI overlay: inserts the compiled plugins
scripts/
  build.mjs            esbuild: src/*.ts -> dist/*.js
examples/
  hello.ts             provider smoke test
  hello.yml            smoke-test composition
bin/
  dsh-bvp.mjs          CLI entry: dsh-bvp [--web] [--port N] [--no-open] [request]
steelcage/
  Dockerfile           Steelcage dev image: app-layer bake (deb extracted)
  run.sh               run it: proven runtime flags, self-elevating
  README.md            get the deb, build, run, flag matrix, alternatives
```

## Status

Demo-grade, and honest about it:

- The harness packages are release candidates (`0.2.2-rc.5`).
- The loop ran end to end against an OpenAI-wire gateway: triage, decompose,
  parallel waves, sandbox compile, verify, report.
- Bespoke by design: one plugin per stage, no framework under cordis.
- The stock dsh Web UI runs the same loop through the `bvp` tool: verified
  end to end — the agent calls the tool, the loop runs in the tool call, the
  report comes back as the tool result.

## License

MIT. See [LICENSE](LICENSE).