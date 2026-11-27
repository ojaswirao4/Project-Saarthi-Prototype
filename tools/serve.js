// Serve SAARTHI locally and link its three apps (citizen, controller, police).
//   node tools/serve.js            → http://localhost:8765 on this computer only
//   node tools/serve.js 8765 lan   → also reachable from phones on the same Wi-Fi (http://<this PC's IP>:8765)
// Opened as plain files the apps still link up between tabs of one browser; the server adds other devices.
// It also keeps the street map working: OpenStreetMap's tile servers refuse a page with no web address.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.resolve(__dirname, '..'), port = +(process.argv[2] || 8765), lan = process.argv[3] === 'lan';
// the database (data/saarthi.db): Node's built-in SQLite prints an "experimental" notice; it works, so hide that
const emitWarning = process.emitWarning;
process.emitWarning = (w, ...a) => (/SQLite/.test(String(w)) ? undefined : emitWarning.call(process, w, ...a));
const DB = require('./db').open(root);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf' };

// ------------------------------------------------------------------ hub: relay messages between the apps
const KEEP = new Set(['advisory', 'advisory-clear', 'report', 'report-update', 'task', 'task-status', 'receipt', 'signal-request', 'signal-reply', 'notice']);
let kept = DB.journal();           // messages an app opened later needs (advisories, reports, tasks...), from the database
const fresh = new Map();           // presence per sender, traffic per area: only the latest
const clients = new Set();
function relay(m) {
  DB.record(m);                    // every advisory, report, task, update, action and login goes into the database
  if (m.type === 'reset') { kept = []; fresh.clear(); }
  else if (KEEP.has(m.type)) { kept.push(m); if (kept.length > 400) kept = kept.slice(-400); }
  else if (m.type === 'presence') fresh.set('p:' + m.from, m);
  else if (m.type === 'bye') fresh.delete('p:' + m.from);
  else if (m.type === 'traffic') fresh.set('t:' + m.area, m);
  const line = `data: ${JSON.stringify(m)}\n\n`;
  for (const res of clients) res.write(line);
}

http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url.endsWith('/hub/stream')) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    for (const m of kept.concat([...fresh.values()])) res.write(`data: ${JSON.stringify(m)}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { clients.delete(res); clearInterval(ping); });
    return;
  }
  if (url.endsWith('/api/history')) { // the History page: ?role=controller|citizen|police&name=...
    const q = new URL(req.url, 'http://x').searchParams;
    try {
      const out = DB.history(q.get('role'), q.get('name'));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(out));
    } catch (e) { res.writeHead(500); res.end(String(e.message)); }
    return;
  }
  if (url.endsWith('/hub') && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try { relay(JSON.parse(body)); res.writeHead(204); } catch (e) { res.writeHead(400); }
      res.end();
    });
    return;
  }
  const p = path.join(root, decodeURIComponent(url));
  const f = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'index.html') : p;
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res);
}).listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`SAARTHI: http://localhost:${port}  (Ctrl+C to stop)`);
  console.log(`  database: ${DB.file}`);
  if (lan) for (const list of Object.values(os.networkInterfaces())) for (const a of list || [])
    if (a.family === 'IPv4' && !a.internal) console.log(`  on phones (same Wi-Fi): http://${a.address}:${port}`);
});
