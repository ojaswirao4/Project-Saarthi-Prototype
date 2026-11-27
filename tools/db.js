// SAARTHI database: one SQLite file (data/saarthi.db), three tables, one per role.
//
//   citizen     what citizens did: logged in, trips, advisories received (and what they chose), reports
//   controller  what the control room did: logged in, advisories sent and cleared, tasks dispatched,
//               signal requests answered, replies to reports, every line of the action log
//   police      what officers did: logged in, each step of a task, signal requests, reports from the road
//
// Every row is one event: when, who, which area, what kind, a reference shared across the tables
// (advisory / task / report / request / trip id) so they can be joined, a status, a one-line summary,
// and the full message as JSON. The server writes every message the apps send (tools/serve.js); the
// History page reads it back. Uses Node's built-in SQLite (Node 22.5+), so nothing to install.
const path = require('path'), fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const ROLES = ['citizen', 'controller', 'police'];
const STORE = new Set(['login', 'trip', 'receipt', 'report', 'report-update', 'advisory', 'advisory-clear', 'task', 'task-status',
  'signal-request', 'signal-reply', 'action', 'reset']);
// messages an app opened later needs (the same list as js/hub.js)
const REPLAY = new Set(['advisory', 'advisory-clear', 'report', 'report-update', 'task', 'task-status', 'receipt', 'signal-request', 'signal-reply', 'notice']);

function open(root) {
  const dir = path.join(root, 'data');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'saarthi.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  for (const t of ROLES) {
    db.exec(`CREATE TABLE IF NOT EXISTS ${t} (
      id        TEXT PRIMARY KEY,   -- message id
      at        INTEGER NOT NULL,   -- ms since 1970
      user_id   TEXT,               -- the login session
      user_name TEXT,
      area      TEXT,
      kind      TEXT NOT NULL,      -- login, trip, receipt, report, advisory, task, task-status, action ...
      ref       TEXT,               -- advisory / task / report / request / trip id, shared across the tables
      status    TEXT,
      summary   TEXT,
      data      TEXT                -- the full message, JSON
    );
    CREATE INDEX IF NOT EXISTS ${t}_kind ON ${t}(kind, at);
    CREATE INDEX IF NOT EXISTS ${t}_ref  ON ${t}(ref);
    CREATE INDEX IF NOT EXISTS ${t}_user ON ${t}(user_name, at);`);
  }
  const ins = {};
  for (const t of ROLES) ins[t] = db.prepare(`INSERT OR IGNORE INTO ${t} (id, at, user_id, user_name, area, kind, ref, status, summary, data)
    VALUES (:id, :at, :user_id, :user_name, :area, :kind, :ref, :status, :summary, :data)`);

  // what one message means, as a row
  function row(m) {
    const ref = m.advId || m.taskId || m.reportId || m.reqId || m.tripId || null;
    let status = null, summary = '';
    switch (m.type) {
      case 'login': summary = `${m.name} logged in as ${m.role}`; break;
      case 'trip': status = m.status; summary = `Trip ${m.status}: ${m.fromName} → ${m.toName}`; break;
      case 'receipt': status = m.choice || (m.seen ? 'opened' : 'delivered'); summary = `Advisory ${status} (${{ 'on-road': 'on the road', approaching: 'about to enter', nearby: 'within 500 m', police: 'officer of the area' }[m.where] || m.where})`; break;
      case 'report': status = 'new'; summary = `Report: ${m.kind} at ${m.where}${m.note ? ` — ${m.note}` : ''}`; break;
      case 'report-update': summary = m.text; break;
      case 'advisory': status = 'sent'; summary = `Advisory sent: ${m.title}${m.reportBy ? ` (from ${m.reportBy}'s report)` : ''}`; break;
      case 'advisory-clear': status = 'cleared'; summary = m.text; break;
      case 'task': status = 'sent'; summary = `Task for ${m.toName}: ${m.title} at ${m.where}`; break;
      case 'task-status': status = m.status; summary = `Task ${m.status}${m.note ? `: ${m.note}` : ''}`; break;
      case 'signal-request': status = 'asked'; summary = `Green for ${m.approach} at ${m.jName}, ${m.mins} min (${m.reason})`; break;
      case 'signal-reply': status = m.ok ? 'approved' : 'declined'; summary = m.text; break;
      case 'action': status = m.chose; summary = `${m.about}: ${m.chose}`; break;
      case 'reset': summary = 'Demo data reset'; break;
    }
    return { id: m.id, at: m.at || Date.now(), user_id: m.from || null, user_name: m.name || null, area: m.area || null, kind: m.type,
      ref, status, summary, data: JSON.stringify(m) };
  }
  function record(m) {
    if (!m || !m.id || !STORE.has(m.type)) return;
    const t = ROLES.includes(m.role) ? m.role : 'controller'; // the login page's reset has no role
    try { ins[t].run(row(m)); } catch (e) { console.error('db:', e.message); }
  }

  // The messages to replay to an app that opens now: the last 12 h, after the last reset.
  function journal() {
    const lastReset = Math.max(0, ...ROLES.map(t => db.prepare(`SELECT MAX(at) AS a FROM ${t} WHERE kind = 'reset'`).get().a || 0));
    const since = Math.max(Date.now() - 12 * 3600e3, lastReset);
    const out = [];
    for (const t of ROLES) for (const r of db.prepare(`SELECT data FROM ${t} WHERE at > ? ORDER BY at`).all(since)) {
      const m = JSON.parse(r.data);
      if (REPLAY.has(m.type)) out.push(m);
    }
    return out.sort((a, b) => a.at - b.at);
  }

  const all = (sql, ...p) => db.prepare(sql).all(...p).map(r => Object.assign({}, r));
  const msgs = (t, kind, where = '', ...p) => all(`SELECT data FROM ${t} WHERE kind = ? ${where} ORDER BY at DESC LIMIT 500`, kind, ...p).map(r => JSON.parse(r.data));
  const by = (list, key) => { const m = new Map(); for (const x of list) { const k = x[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };

  // History for one role. The controller sees all three tables; a citizen or an officer sees their own rows.
  function history(role, name) {
    const counts = {};
    for (const t of ROLES) counts[t] = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    const out = { role, name, file: file, tables: counts };
    const statuses = by(msgs('police', 'task-status'), 'taskId');
    const timeline = id => {
      const ev = (statuses.get(id) || []).slice().sort((a, b) => a.at - b.at), at = s => (ev.find(e => e.status === s) || {}).at || null;
      const last = ev[ev.length - 1];
      return { accepted: at('accepted'), arrived: at('arrived'), cleared: at('cleared'), declined: at('declined'), status: last ? last.status : 'sent', note: (ev.find(e => e.note) || {}).note || '' };
    };
    if (role === 'controller') {
      const polRec = by(msgs('police', 'receipt'), 'advId');
      const receipts = by(msgs('citizen', 'receipt'), 'advId'), clears = new Map(msgs('controller', 'advisory-clear').map(m => [m.advId, m]));
      out.advisories = msgs('controller', 'advisory').map(a => {
        const rs = by(receipts.get(a.advId) || [], 'from'), people = [...rs.values()].map(l => ({ name: l[0].name, where: l.find(x => x.where).where,
          opened: l.some(x => x.seen), choice: (l.find(x => x.choice) || {}).choice || null }));
        const c = clears.get(a.advId);
        return { at: a.at, by: a.name, area: a.area, title: a.title, where: a.where, kind: a.kind, cleared: c ? c.at : null, fromReport: a.reportBy || null,
          officers: [...new Set((polRec.get(a.advId) || []).map(x => x.name))],
          reached: people.length, opened: people.filter(p => p.opened).length, rerouted: people.filter(p => p.choice === 'reroute').length, people };
      });
      const tasks = msgs('controller', 'task'), taskByReport = new Map(tasks.filter(t => t.reportId).map(t => [t.reportId, t]));
      const updates = by(msgs('controller', 'report-update'), 'reportId');
      out.reports = msgs('citizen', 'report').concat(msgs('police', 'report')).sort((a, b) => b.at - a.at).map(r => {
        const t = taskByReport.get(r.reportId), tl = t ? timeline(t.taskId) : null, u = (updates.get(r.reportId) || []).sort((a, b) => a.at - b.at);
        return { at: r.at, from: r.name, role: r.role, area: r.area, kind: r.kind, where: r.where, note: r.note, firstReply: u[0] ? u[0].at : null,
          lastUpdate: u.length ? u[u.length - 1].text : null, officer: t ? t.toName : null, cleared: tl ? tl.cleared : null };
      });
      out.tasks = tasks.map(t => Object.assign({ at: t.at, by: t.name, officer: t.toName, title: t.title, where: t.where, area: t.area, source: t.reportId ? 'report' : t.incId != null ? 'incident' : 'junction' }, timeline(t.taskId)));
      const replies = new Map(msgs('controller', 'signal-reply').map(m => [m.reqId, m]));
      out.signals = msgs('police', 'signal-request').map(q => { const r = replies.get(q.reqId); return { at: q.at, officer: q.name, junction: q.jName, approach: q.approach, mins: q.mins, reason: q.reason, answer: r ? (r.ok ? 'approved' : 'declined') : 'no answer', answeredAt: r ? r.at : null, by: r ? r.name : null }; });
      out.actions = msgs('controller', 'action').map(a => ({ at: a.at, clock: a.clock, who: a.who, area: a.area, about: a.about, suggested: a.suggested, chose: a.chose, resp: a.resp }));
      out.logins = ROLES.flatMap(t => msgs(t, 'login')).sort((a, b) => b.at - a.at).map(l => ({ at: l.at, name: l.name, role: l.role, area: l.area }));
    } else if (role === 'citizen') {
      const advs = new Map(msgs('controller', 'advisory').map(a => [a.advId, a]));
      const mine = msgs('citizen', 'receipt', 'AND user_name = ?', name);
      out.advisories = [...by(mine, 'advId').entries()].map(([id, l]) => { const a = advs.get(id) || {}; return { at: Math.min(...l.map(x => x.at)), title: a.title || '(advisory)', where: a.where, opened: l.some(x => x.seen), choice: (l.find(x => x.choice) || {}).choice || null }; });
      const updates = by(msgs('controller', 'report-update'), 'reportId');
      out.reports = msgs('citizen', 'report', 'AND user_name = ?', name).map(r => ({ at: r.at, kind: r.kind, where: r.where, note: r.note, updates: (updates.get(r.reportId) || []).sort((a, b) => a.at - b.at).map(u => ({ at: u.at, text: u.text })) }));
      const trips = by(msgs('citizen', 'trip', 'AND user_name = ?', name), 'tripId');
      out.trips = [...trips.values()].map(l => { l.sort((a, b) => a.at - b.at); const s = l[0], e = l[l.length - 1]; return { at: s.at, from: s.fromName, to: s.toName, km: s.km, status: e.status, ended: e.status !== 'started' ? e.at : null, rerouted: l.some(x => x.status === 'rerouted') }; });
    } else if (role === 'police') {
      const tasks = msgs('controller', 'task').filter(t => t.toName === name);
      out.tasks = tasks.map(t => Object.assign({ at: t.at, by: t.name, title: t.title, where: t.where, area: t.area }, timeline(t.taskId)));
      const replies = new Map(msgs('controller', 'signal-reply').map(m => [m.reqId, m]));
      out.signals = msgs('police', 'signal-request', 'AND user_name = ?', name).map(q => { const r = replies.get(q.reqId); return { at: q.at, junction: q.jName, approach: q.approach, mins: q.mins, reason: q.reason, answer: r ? (r.ok ? 'approved' : 'declined') : 'no answer', by: r ? r.name : null }; });
      out.reports = msgs('police', 'report', 'AND user_name = ?', name).map(r => ({ at: r.at, kind: r.kind, where: r.where, note: r.note }));
    }
    return out;
  }

  return { record, journal, history, file };
}

module.exports = { open, ROLES };
