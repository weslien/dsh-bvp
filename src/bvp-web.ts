// Web dashboard plugin: serves a live view of the loop over SSE and accepts
// new requests from the page. Console mode never loads this plugin; the CLI's
// --web flag loads web.yml, which loads it after the loop plugin. Binds to
// localhost only — the dashboard is a local tool, not a service.
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { onBvpEvent, type BvpEvent } from './bvp-loop.ts'

export const name = 'bvp-web'
export const inject = ['bvpLoop']

const HISTORY_LIMIT = 1000

export function apply(ctx: any) {
  const port = Number(process.env.BVP_WEB_PORT ?? 4173)
  const events: BvpEvent[] = []
  const clients = new Set<ServerResponse>()
  let running = false

  // Every loop event joins the replay buffer and streams to live clients.
  // A new run clears the buffer, so a refresh always shows the latest run.
  onBvpEvent((e) => {
    if (e.type === 'run-start') events.length = 0
    events.push(e)
    if (events.length > HISTORY_LIMIT) events.shift()
    const frame = 'data: ' + JSON.stringify(e) + '\n\n'
    for (const client of clients) client.write(frame)
  })

  function sendHtml(res: ServerResponse) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(DASHBOARD_HTML)
  }

  function sendEvents(res: ServerResponse) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })
    // Replay the buffered run so a refresh shows history, then go live.
    for (const e of events) res.write('data: ' + JSON.stringify(e) + '\n\n')
    clients.add(res)
    res.on('close', () => clients.delete(res))
  }

  function readJson(req: IncomingMessage): Promise<any> {
    return new Promise((resolve, reject) => {
      let buf = ''
      req.on('data', (d) => {
        buf += d
        if (buf.length > 100_000) reject(new Error('body too large'))
      })
      req.on('end', () => {
        try {
          resolve(JSON.parse(buf || '{}'))
        } catch {
          reject(new Error('bad json'))
        }
      })
      req.on('error', reject)
    })
  }

  function sendJson(res: ServerResponse, code: number, body: any) {
    res.writeHead(code, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }

  const server = createServer(async (req, res) => {
    const url = (req.url ?? '/').split('?')[0]
    try {
      if (req.method === 'GET' && url === '/') return sendHtml(res)
      if (req.method === 'GET' && url === '/events') return sendEvents(res)
      if (req.method === 'POST' && url === '/run') {
        const body = await readJson(req)
        const request = String(body.request ?? '').trim()
        if (!request) return sendJson(res, 400, { ok: false, error: 'request is empty' })
        if (running) return sendJson(res, 409, { ok: false, error: 'a run is already in flight' })
        sendJson(res, 202, { ok: true, request })
        running = true
        // run() never rejects; it emits run-error and run-done itself.
        ctx.bvpLoop.run(request).finally(() => {
          running = false
        })
        return
      }
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
    } catch (e: any) {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end(String(e?.message ?? e))
    }
  })
  server.requestTimeout = 0 // SSE streams stay open

  server.on('error', (e: any) => {
    console.error('[bvp-web] cannot listen on 127.0.0.1:' + port + ' - ' + (e?.message ?? e))
    process.exit(1)
  })

  server.listen(port, '127.0.0.1', () => {
    console.log('[bvp-web] dashboard on http://127.0.0.1:' + port + ' (localhost only)')
    console.log('[bvp-web] submit a request on the page; the loop runs in this process')
  })
}

const DASHBOARD_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>dsh-bvp — live loop</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #0d1117; color: #c9d1d9; font: 14px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  header { display: flex; align-items: baseline; gap: 12px; padding: 16px 20px 8px; }
  h1 { font-size: 16px; margin: 0; color: #e6edf3; }
  h1 .dim { color: #7d8590; font-weight: normal; }
  #status { margin-left: auto; font-size: 12px; padding: 2px 10px; border-radius: 10px; background: #21262d; color: #7d8590; }
  #status.running { background: #1f6feb33; color: #58a6ff; }
  #status.done { background: #23863633; color: #3fb950; }
  #status.warn { background: #d2992233; color: #d29922; }
  form { display: flex; gap: 8px; padding: 0 20px 12px; }
  input { flex: 1; background: #161b22; border: 1px solid #30363d; color: #e6edf3; border-radius: 6px; padding: 8px 12px; font: inherit; }
  input:focus { outline: none; border-color: #58a6ff; }
  button { background: #238636; border: 0; color: #fff; border-radius: 6px; padding: 8px 18px; font: inherit; cursor: pointer; }
  button:disabled { background: #21262d; color: #7d8590; cursor: default; }
  main { padding: 0 20px 40px; max-width: 980px; }
  .ev { border-left: 2px solid #30363d; padding: 4px 0 4px 12px; margin: 6px 0; }
  .ev .tag { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: #7d8590; }
  .ev.request { border-color: #58a6ff; }
  .ev.good { border-color: #3fb950; }
  .ev.warn { border-color: #d29922; }
  .ev.bad { border-color: #f85149; }
  .big { color: #e6edf3; font-size: 15px; }
  .dim { color: #7d8590; }
  .badge { display: inline-block; font-size: 11px; padding: 1px 8px; border-radius: 10px; background: #21262d; }
  .badge.dispatch { background: #23863633; color: #3fb950; }
  .badge.ok { background: #23863633; color: #3fb950; }
  .badge.issues { background: #da363333; color: #f85149; }
  details { margin: 2px 0; }
  summary { cursor: pointer; color: #58a6ff; }
  pre { white-space: pre-wrap; background: #161b22; border: 1px solid #21262d; border-radius: 6px; padding: 8px 10px; margin: 4px 0; }
  .piece { margin: 2px 0; }
  .piece b { color: #e6edf3; }
</style>
</head>
<body>
<header>
  <h1>dsh-bvp <span class="dim">· the request loop, live</span></h1>
  <span id="status">idle</span>
</header>
<form id="f">
  <input id="q" placeholder="enter a request — e.g. write a python cli that counts words in a text file" autocomplete="off" autofocus>
  <button id="go">run</button>
</form>
<main id="feed"></main>
<script>
(function () {
  var feed = document.getElementById('feed')
  var status = document.getElementById('status')
  var form = document.getElementById('f')
  var input = document.getElementById('q')
  var button = document.getElementById('go')

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    })
  }
  function add(cls, html) {
    var div = document.createElement('div')
    div.className = 'ev' + (cls ? ' ' + cls : '')
    div.innerHTML = html
    feed.appendChild(div)
    window.scrollTo(0, document.body.scrollHeight)
  }
  function setStatus(text, cls) {
    status.textContent = text
    status.className = cls || ''
  }
  function setRunning(on) {
    button.disabled = on
    setStatus(on ? 'running' : 'idle', on ? 'running' : '')
  }

  var es = new EventSource('/events')
  es.onmessage = function (m) { render(JSON.parse(m.data)) }

  function render(e) {
    switch (e.type) {
      case 'run-start':
        feed.innerHTML = ''
        setRunning(true)
        add('request', '<div class="tag">request</div><div class="big">' + esc(e.request) + '</div>')
        break
      case 'triage':
        add('', '<div class="tag">triage <span class="dim">model ' + esc(e.model) + '</span></div>' +
          '<span class="badge ' + (e.verdict === 'DISPATCH' ? 'dispatch' : 'issues') + '">' + esc(e.verdict) + '</span> ' + esc(e.reason))
        break
      case 'decompose': {
        var html = '<div class="tag">decompose <span class="dim">model ' + esc(e.model) + '</span> — dependency graph</div>'
        for (var i = 0; i < e.pieces.length; i++) {
          var p = e.pieces[i]
          var deps = (p.depends_on && p.depends_on.length) ? ' <span class="dim">after ' + esc(p.depends_on.join(', ')) + '</span>' : ''
          html += '<div class="piece"><b>' + esc(p.id) + '</b> &rarr; <b>' + esc(p.specialty) + '</b>: ' + esc(p.task) + deps + '</div>'
        }
        add('', html)
        break
      }
      case 'workspace':
        add(e.status === 'started' ? '' : 'warn',
          '<div class="tag">sandbox</div>' + (e.status === 'started' ? 'gVisor container up' : 'unavailable (' + esc(e.reason) + ') — text only'))
        break
      case 'wave':
        add('', '<div class="tag">wave ' + e.wave + '</div>' + esc(e.pieces.map(function (p) { return p.id }).join(', ')) + (e.parallel ? ' <span class="dim">parallel</span>' : ''))
        break
      case 'file':
        add('', '<span class="dim">&rarr; wrote</span> ' + esc(e.path) + ' <span class="dim">(from ' + esc(e.from) + ')</span>')
        break
      case 'result':
        add('', '<div class="tag">' + esc(e.result.specialty) + ' <span class="dim">model ' + esc(e.result.model) + '</span></div>' +
          '<details><summary>output</summary><pre>' + esc(e.result.output) + '</pre></details>')
        break
      case 'run':
        add('', '<div class="tag">sandbox</div>executing ' + esc(e.files.join(', ')) + ' in gVisor')
        break
      case 'run-result':
        var ok = String(e.exec.stdout || '').indexOf('COMPILE_OK') >= 0
        add(ok ? 'good' : 'warn', '<div class="tag">sandbox</div>' + (ok ? 'compiled OK in gVisor' : 'run exited ' + e.exec.code))
        break
      case 'cycle':
        add('warn', '<div class="tag">dependency cycle</div>' + esc(e.stuck.join(', ')) + ' — running in order')
        break
      case 'waves-done':
        add('', '<span class="dim">' + e.waves + ' wave(s), ' + e.pieces + ' piece(s) done</span>')
        break
      case 'verify':
        add(e.ok ? 'good' : 'bad', '<div class="tag">verify <span class="dim">model ' + esc(e.model) + '</span></div>' +
          '<span class="badge ' + (e.ok ? 'ok' : 'issues') + '">' + (e.ok ? 'ok' : 'issues') + '</span> ' + esc(e.notes))
        break
      case 'report':
        add('good', '<div class="tag">report <span class="dim">model ' + esc(e.model) + '</span></div><pre>' + esc(e.text) + '</pre>')
        break
      case 'run-error':
        add('bad', '<div class="tag">loop error</div>' + esc(e.message))
        break
      case 'run-done':
        setRunning(false)
        setStatus('done', 'done')
        break
    }
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault()
    var request = input.value.trim()
    if (!request || button.disabled) return
    fetch('/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ request: request }),
    }).then(function (r) {
      if (r.status === 409) { setStatus('busy', 'warn'); return }
      if (!r.ok) { setStatus('error', 'warn'); return }
      input.value = ''
    }).catch(function () { setStatus('offline', 'warn') })
  })
})()
</script>
</body>
</html>`