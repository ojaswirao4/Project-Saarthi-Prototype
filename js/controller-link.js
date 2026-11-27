/* Controller side of the link to the citizen and traffic police apps.
 *
 *  - Advisory sent in the console → pushed to SAARTHI app users on those roads or about to enter them.
 *    Each phone answers (delivered, on the road / about to enter, opened, taking the way round) and the
 *    incident card shows it live. When the incident is cleared, the apps are told the road is open again.
 *  - Citizen and officer reports from the road → the Needs attention list, with Show, Send officer,
 *    Log as incident, Dismiss.
 *  - Tasks for officers (from a report, an incident card, or a blocked junction's marshal) → the police app;
 *    their Accepted / On scene / Cleared comes back here. "Cleared" asks the controller to close the incident.
 *  - An officer's request to hold a green → the controller approves (manual override) or declines.
 *  - Every 2 s: the live traffic picture for the apps' maps, and where each officer and app user is.
 * Runs inside controller.html; console.js calls the hooks below. */
(function () {
  'use strict';
  const HUB = window.SAARTHI_HUB, SH = window.SAARTHI_SHELL, S = window.SAARTHI;
  const HOOKS = window.SAARTHI_CONSOLE_HOOKS = window.SAARTHI_CONSOLE_HOOKS || {};
  const esc = SH.esc;
  const me = HUB.session();
  let CON = null;

  const advs = new Map();     // advId -> { inc, msg, rec: Map(citizenId -> receipt) }
  const reports = new Map();  // reportId -> { msg, status, task, at }
  const tasks = new Map();    // taskId -> { msg, status, history: [], officer }
  const sigReqs = new Map();  // reqId -> { msg, answer }
  const clearAsks = new Map(); // incident id -> task status message saying it is cleared

  const KIND = { crash: 'Crash', breakdown: 'Broken-down vehicle', parking: 'Illegal parking', waterlogging: 'Waterlogging',
    signal: 'Signal not working', pothole: 'Pothole / road damage', jam: 'Heavy jam', other: 'Other problem', backup: 'Officer needs backup', tow: 'Tow truck needed', info: 'Info from the road' };
  // which incident a report from the road becomes when the controller drafts an advisory from it
  const AS_INCIDENT = { crash: ['crash'], breakdown: ['crash'], parking: ['crash'], tow: ['crash'], pothole: ['crash'], waterlogging: ['closure', 'Waterlogging'] };
  const TASK_ST = { sent: 'Sent, waiting for the officer', accepted: 'Accepted, on the way', arrived: 'On scene', cleared: 'Reported cleared', declined: 'Declined, busy' };

  const sim = () => CON && CON.sim;
  const officers = () => HUB.people('police', CON ? CON.area : me.area);
  const citizens = () => HUB.people('citizen', CON ? CON.area : me.area);
  const busy = o => [...tasks.values()].some(t => t.msg.to === o.from && !['cleared', 'declined'].includes(t.status));
  function nearest(x, y) {
    let best = null, bd = Infinity;
    for (const o of officers()) { if (o.x == null) continue; const d = Math.hypot(o.x - x, o.y - y) + (busy(o) ? 1e6 : 0); if (d < bd) { bd = d; best = o; } }
    return best;
  }
  function linkPoint(id) {
    const L = sim() && sim().links[id];
    return L ? S.lanePoint(L, 0, L.length / 2) : null;
  }
  const clockNow = () => (sim() ? S.fmtClock(sim().t).slice(0, 5) : SH.hhmm(Date.now()));

  // ------------------------------------------------------------------ tasks for officers
  function dispatch(officer, t) {
    const m = HUB.send('task', Object.assign({ taskId: `task-${Date.now().toString(36)}`, to: officer.from, toName: officer.name }, t));
    tasks.set(m.taskId, { msg: m, status: 'sent', history: [{ st: 'sent', at: m.at }], officer: officer.name });
    CON.act(`Police · ${t.title}`, `Nearest free officer: ${officer.name}`, `Sent ${officer.name}`, null);
    return m;
  }
  function taskFor(pred) { return [...tasks.values()].filter(t => pred(t.msg)); }
  function taskLine(t) {
    const last = t.history[t.history.length - 1];
    return `${t.officer}: ${TASK_ST[t.status] || t.status} (${SH.hhmm(last.at)})`;
  }

  // ------------------------------------------------------------------ messages from the apps
  HUB.on('receipt', m => {
    const a = advs.get(m.advId); if (!a) return;
    if (m.role === 'police') { a.pol.set(m.from, { name: m.name, at: m.at }); CON && CON.renderList(); return; } // an officer of the area got it
    const r = a.rec.get(m.from) || { name: m.name };
    Object.assign(r, { where: m.where || r.where, seen: r.seen || !!m.seen, choice: m.choice || r.choice, at: m.at });
    a.rec.set(m.from, r);
    CON && CON.renderList();
  });
  HUB.on('report', m => {
    if (m.area !== (CON ? CON.area : me.area) || reports.has(m.reportId)) return;
    reports.set(m.reportId, { msg: m, status: 'new', at: m.at });
    if (CON) {
      SH.notify({ title: `${m.role === 'police' ? 'Officer' : 'Citizen'} report: ${KIND[m.kind] || m.kind}`, body: `${m.where}${m.note ? ' · ' + m.note : ''} (${m.name})`, app: 'SAARTHI · Reports', kind: m.kind === 'crash' || m.kind === 'backup' ? 'crit' : 'warn',
        ms: 25000, render: el => miniMap(el, m), onOpen: () => flyTo(m.x, m.y) });
      CON.renderQueue();
    }
  });
  HUB.on('task-status', m => {
    const t = tasks.get(m.taskId); if (!t) return;
    t.status = m.status; t.history.push({ st: m.status, at: m.at, note: m.note });
    if (!CON) return;
    CON.act(`Police · ${t.msg.title}`, '', `${t.officer}: ${TASK_ST[m.status] || m.status}${m.note ? ` ("${m.note}")` : ''}`, null);
    if (m.status === 'cleared' || m.status === 'declined') {
      SH.notify({ title: `${t.officer}: ${m.status === 'cleared' ? 'cleared' : 'cannot take it'}`, body: `${t.msg.title}: ${t.msg.where}${m.note ? ' · ' + m.note : ''}`, app: 'SAARTHI · Field', kind: m.status === 'cleared' ? 'ok' : 'warn' });
    }
    if (m.status === 'cleared') {
      if (t.msg.incId != null) clearAsks.set(t.msg.incId, m);
      if (t.msg.reportId) { const r = reports.get(t.msg.reportId); if (r) { r.status = 'resolved'; tellReporter(r, `Cleared by ${t.officer} at ${SH.hhmm(m.at)}. Thank you for reporting.`); } }
    }
    if (t.msg.reportId && (m.status === 'accepted' || m.status === 'arrived')) {
      const r = reports.get(t.msg.reportId); if (r) tellReporter(r, m.status === 'accepted' ? `${t.officer} (Traffic Police) is on the way.` : `${t.officer} has reached the spot.`);
    }
    CON.renderQueue(); CON.renderList(); CON.renderLog();
  });
  HUB.on('signal-request', m => {
    if (m.area !== (CON ? CON.area : me.area) || sigReqs.has(m.reqId)) return;
    sigReqs.set(m.reqId, { msg: m, answer: null });
    if (CON) { SH.notify({ title: `${m.name} asks for a green`, body: `${m.approach} at ${m.jName}, ${m.mins} min · ${m.reason}`, app: 'SAARTHI · Field', kind: 'warn' }); CON.renderQueue(); }
  });
  // Show a place on the controller's map: zoom in on it.
  function flyTo(x, y) { const R = CON.R; R.view.z = Math.max(R.view.z, 6); R.view.cx = x; R.view.cy = y; R.layout(); }
  // A flag where a report came from (drawn on the controller's map and on the small maps).
  function drawFlag(ctx, s, x, y, label, color, pulse) {
    const k = 1 / s;
    if (pulse) { ctx.strokeStyle = color; ctx.globalAlpha = 0.35 + 0.35 * Math.sin(performance.now() / 220); ctx.lineWidth = 3 * k; ctx.beginPath(); ctx.arc(x, y, 16 * k, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1; }
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(x, y, 5 * k, 2.2 * k, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#111'; ctx.lineWidth = 2.2 * k; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 30 * k); ctx.stroke();
    ctx.fillStyle = color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2 * k;
    ctx.beginPath(); ctx.moveTo(x, y - 30 * k); ctx.lineTo(x + 18 * k, y - 24.5 * k); ctx.lineTo(x, y - 19 * k); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 3 * k, 0, Math.PI * 2); ctx.fill();
    if (label) CON.R.pill(label, x + 4 * k, y - 38 * k, '#fff', color, 'center'); // labels only on the main map
  }
  const flagColor = m => (m.role === 'police' ? '#1e3a8a' : m.kind === 'crash' ? '#d03b3b' : '#e8590c');
  // A small live map of the reported place inside the notification: the controller sees where it is at a glance.
  function miniMap(el, m) {
    if (!CON || !CON.sim || m.x == null) return;
    const box = document.createElement('div'); box.className = 'push-map';
    box.innerHTML = '<canvas></canvas><span>Click to show on the main map</span>';
    el.insertBefore(box, el.querySelector('.push-acts') || el.querySelector('.push-x'));
    const R2 = new window.Renderer(box.querySelector('canvas'));
    R2.sim = CON.sim; R2.theme = CON.R.theme; R2.selected = null;
    let n = 0;
    const draw = () => {
      if (!box.isConnected || n++ > 60) return;
      if (!R2.scale) R2.resize();
      if (R2.scale) {
        R2.view.z = 9; R2.view.cx = m.x; R2.view.cy = m.y; R2.layout();
        R2.draw(performance.now()); R2.world();
        drawFlag(R2.ctx, R2.scale, m.x, m.y, null, flagColor(m), false);
      }
      setTimeout(draw, 400); // live: vehicles move, and map tiles fill in as they load
    };
    requestAnimationFrame(draw);
  }
  function tellReporter(r, text) {
    r.update = text;
    HUB.send('report-update', { reportId: r.msg.reportId, to: r.msg.from, text });
  }

  // ------------------------------------------------------------------ console hooks
  HOOKS.ready = () => {
    CON = window.SAARTHI_CONSOLE;
    // reports, tasks and requests from before this page opened (the last 2 h)
    const recent = m => Date.now() - m.at < 2 * 3600 * 1000;
    for (const m of HUB.history('report').filter(recent)) if (m.area === CON.area && !reports.has(m.reportId)) reports.set(m.reportId, { msg: m, status: 'new', at: m.at });
    for (const m of HUB.history('task').filter(recent)) tasks.set(m.taskId, { msg: m, status: 'sent', history: [{ st: 'sent', at: m.at }], officer: m.toName });
    for (const m of HUB.history('task-status').filter(recent)) { const t = tasks.get(m.taskId); if (t) { t.status = m.status; t.history.push({ st: m.status, at: m.at }); } }
    for (const m of HUB.history('task')) { const t = tasks.get(m.taskId); if (t && t.msg.reportId && reports.get(t.msg.reportId)) reports.get(t.msg.reportId).status = t.status === 'cleared' ? 'resolved' : 'police'; }
    for (const m of HUB.history('signal-request').filter(recent)) if (!sigReqs.has(m.reqId)) sigReqs.set(m.reqId, { msg: m, answer: null });
    for (const m of HUB.history('signal-reply')) { const q = sigReqs.get(m.reqId); if (q) q.answer = m.ok ? 'approved' : 'declined'; }
    // a panel for the people on the ground and on the app
    const side = document.querySelector('.cside'), q = document.querySelector('#p-queue');
    const p = document.createElement('div');
    p.className = 'cpanel'; p.id = 'p-field';
    p.innerHTML = '<h2>Field &amp; public <span class="qn" id="c-fn"></span></h2><div id="c-field"></div>';
    side.insertBefore(p, q.nextSibling);
    p.addEventListener('click', e => {
      const b = e.target.closest('button[data-of]'); if (!b) return;
      const o = officers().find(x => x.from === b.dataset.of);
      if (o && o.x != null) { const R = CON.R; R.view.z = Math.max(R.view.z, 5); R.view.cx = o.x; R.view.cy = o.y; R.layout(); }
    });
  };

  // every line of the action log also goes to the database (controller table)
  HOOKS.act = a => HUB.send('action', { area: CON ? CON.area : me.area, clock: S.fmtClock(a.t), who: a.who, about: a.about, suggested: a.suggested, chose: a.chose, resp: a.resp });

  HOOKS.sent = inc => {
    const advId = `adv-${Date.now().toString(36)}`;
    inc.advId = advId;
    const sm = sim();
    const rep = inc.fromReport;
    // Goes to the citizens at that location (each app checks: on these roads, about to enter them, or within
    // ~500 m) and to the traffic police of this area. Nobody else sees it.
    const m = HUB.send('advisory', { advId, area: CON.area, kind: inc.type, title: inc.sent.title, body: inc.sent.body, where: inc.where,
      ids: inc.ids, untilClock: inc.until != null ? S.fmtClock(inc.until).slice(0, 5) : null, sentClock: S.fmtClock(sm.t).slice(0, 5),
      reportId: rep ? rep.reportId : null, reportBy: rep ? rep.name : null });
    advs.set(advId, { inc, msg: m, rec: new Map(), pol: new Map() });
    const r = rep && reports.get(rep.reportId);
    if (r) { r.status = 'advised'; tellReporter(r, `Thank you. The control room sent an advisory to drivers: "${inc.sent.title}"`); }
    const n = officers().length;
  };

  HOOKS.cardHTML = inc => {
    const out = [];
    if (inc.advId) {
      const a = advs.get(inc.advId), rec = a ? [...a.rec.values()] : [];
      const on = rec.filter(r => r.where === 'on-road').length, ap = rec.filter(r => r.where === 'approaching').length, nb = rec.filter(r => r.where === 'nearby').length;
      const seen = rec.filter(r => r.seen).length, round = rec.filter(r => r.choice === 'reroute').length;
      out.push(`<div class="app-reach"><span class="badge-app">SAARTHI app</span> ${rec.length
        ? `pushed to <b>${rec.length}</b> user${rec.length === 1 ? '' : 's'} within 500 m${on ? ` (${on} on the road itself)` : ''} · <b>${seen}</b> opened · <b>${round}</b> taking the way round`
        : 'no app user within 500 m yet; anyone who comes within 500 m gets it'}${inc.done ? ' · told the road is open again' : ''}</div>`);
      const pol = a ? [...a.pol.values()] : [];
      out.push(`<div class="app-reach"><span class="badge-pol">Police</span> ${pol.length ? `sent to <b>${pol.length}</b> officer${pol.length === 1 ? '' : 's'} of this area: ${esc(pol.map(p => p.name).join(', '))}` : 'no officer of this area online'}</div>`);
      if (a && a.msg.reportBy) out.push(`<div class="app-reach muted">From ${esc(a.msg.reportBy)}'s report from the road</div>`);
      if (rec.length) out.push(`<ul class="app-who">${rec.slice(0, 6).map(r => `<li>${esc(r.name)} <span>${r.where === 'on-road' ? 'on the road' : r.where === 'approaching' ? 'about to enter' : 'within 500 m'}${r.choice === 'reroute' ? ' · way round' : r.choice === 'continue' ? ' · keeping route' : r.seen ? ' · opened' : ''}</span></li>`).join('')}</ul>`);
    }
    for (const t of taskFor(m => m.incId === inc.id)) out.push(`<div class="app-reach"><span class="badge-pol">Police</span> ${esc(taskLine(t))}</div>`);
    return out.join('');
  };
  HOOKS.cardButtons = inc => (!inc.done && inc.type !== 'ambulance' && officers().length && !taskFor(m => m.incId === inc.id).some(t => !['cleared', 'declined'].includes(t.status))
    ? `<button class="btn btn-sm btn-ghost" data-a="police" data-id="${inc.id}">Send officer</button>` : '');
  HOOKS.cardAct = (inc, a) => {
    if (a !== 'police') return;
    const pt = linkPoint(inc.ids[0]); if (!pt) return;
    const o = nearest(pt[0], pt[1]);
    if (!o) return CON.flash('No traffic police officer is online in this area.');
    dispatch(o, { incId: inc.id, kind: inc.type, title: inc.type === 'closure' ? 'Man the road closure' : inc.type === 'crash' ? 'Crash: clear the road' : 'Event crowd: manage traffic',
      where: inc.where, x: pt[0], y: pt[1], link: inc.ids[0], note: inc.type === 'closure' ? 'Barricade and turn traffic round as per the advisory.' : '' });
  };

  HOOKS.marshal = j => {
    const o = nearest(j.x, j.y);
    if (o) dispatch(o, { kind: 'junction', title: 'Blocked junction: wave vehicles out', where: sim().jName(j), x: j.x, y: j.y, j: j.id, note: 'Camera alert: vehicles stuck inside the junction.' });
  };

  HOOKS.queue = () => {
    const out = [], sm = sim();
    if (!sm) return out;
    for (const r of reports.values()) {
      if (r.status !== 'new') continue;
      const m = r.msg, pt = [m.x, m.y], o = officers().length ? nearest(m.x, m.y) : null;
      const kindTxt = KIND[m.kind] || m.kind;
      const btns = [['show', 'Show']];
      const fromPolice = m.role === 'police', canAdvise = !!m.link && !['backup', 'signal'].includes(m.kind);
      // an officer's information is usually for passing on to drivers: Draft advisory first; for a citizen's report, an officer first
      if (fromPolice && canAdvise) btns.push(['advise', 'Draft advisory', 1]);
      if (o && !(fromPolice && o.from === m.from)) btns.push(['police', `Send ${o.name.replace(/^(Const\.|SI|HC|ASI|Insp\.)\s*/, '').split(' ')[0]}`, fromPolice ? 0 : 1]);
      if (!fromPolice && canAdvise) btns.push(['advise', 'Draft advisory']);
      btns.push(['dismiss', 'Dismiss']);
      out.push({ key: `rep:${m.reportId}`, sev: ['crash', 'backup'].includes(m.kind) ? 1 : 2, t: sm.t, noAck: true,
        title: `${m.role === 'police' ? 'Officer' : 'Citizen'} report: ${kindTxt}`, detail: `${m.where}${m.note ? `: "${m.note}"` : ''}. From ${m.name}, ${SH.ago(m.at)}.`, btns,
        ext: a => {
          if (a === 'show') { flyTo(pt[0], pt[1]); return; }
          if (a === 'police' && o) { dispatch(o, { reportId: m.reportId, kind: m.kind, title: `${kindTxt} reported`, where: m.where, x: m.x, y: m.y, link: m.link, note: m.note || '' }); r.status = 'police'; tellReporter(r, `Seen by the control room. ${o.name} (Traffic Police) has been sent.`); }
          if (a === 'advise') { // the report becomes an incident on that road; logging it opens the advisory draft
            const [type, reason] = AS_INCIDENT[m.kind] || ['closure', 'Other'];
            if (type === 'crash') CON.prefillCrash(m.link, m); else CON.prefillClosure(m.link, reason, m);
            r.status = 'advising'; tellReporter(r, 'Seen by the control room. An advisory to drivers is being prepared.');
            CON.act(`Report · ${kindTxt}: ${m.where}`, `${fromPolice ? 'Officer' : 'Citizen'} report from the road`, `Drafting an advisory (${type === 'crash' ? 'lane blocked' : 'road closure'})`, null);
            CON.flash(`Check the ${type === 'crash' ? 'crash' : 'road closure'} form for ${m.where} and log it: the advisory draft opens next.`);
          }
          if (a === 'dismiss') { r.status = 'dismissed'; tellReporter(r, 'Checked by the control room: no action needed right now.'); CON.act(`Report · ${kindTxt}: ${m.where}`, '', 'Dismissed', null); }
        } });
    }
    for (const q of sigReqs.values()) {
      if (q.answer) continue;
      const m = q.msg, j = sm.nodes[m.j];
      if (!j) continue;
      out.push({ key: `sig:${m.reqId}`, sev: 2, t: sm.t, noAck: true, title: `${m.name} asks for a green at ${m.jName}`,
        detail: `Hold green for ${m.approach}, ${m.mins} min. Reason: ${m.reason}.`, btns: [['approve', 'Approve', 1], ['show', 'Show'], ['decline', 'Decline']],
        ext: a => {
          if (a === 'show') { CON.showJunction(j); CON.openJunction(j); return; }
          const ok = a === 'approve';
          if (ok) { const c = sm.ctrl(j); sm.setOverride(c, 'hold', m.i, m.mins); CON.openJunction(c); }
          q.answer = ok ? 'approved' : 'declined';
          HUB.send('signal-reply', { reqId: m.reqId, to: m.from, ok, text: ok ? `Approved: green held for ${m.approach} for ${m.mins} min.` : 'Declined by the control room.' });
          CON.act(`Signal · ${m.jName}`, `${m.name} asked: green for ${m.approach}, ${m.mins} min`, ok ? 'Approved: manual override' : 'Declined', null);
        } });
    }
    for (const [incId, m] of clearAsks) {
      const inc = CON.incidents.find(i => i.id === incId);
      if (!inc || inc.done) { clearAsks.delete(incId); continue; }
      out.push({ key: `clr:${incId}`, sev: 2, t: sm.t, noAck: true, title: `${m.name} reports it cleared: ${inc.title}`, detail: `${inc.where}${m.note ? `: "${m.note}"` : ''}. Close it and tell the app users the road is open?`,
        btns: [['end', 'Mark cleared', 1], ['keep', 'Keep it open']],
        ext: a => {
          clearAsks.delete(incId);
          if (a === 'end') { CON.endIncident(inc); CON.act(`${inc.title}: ${inc.where}`, `${m.name} reported it cleared`, 'Marked cleared', null); }
          else CON.act(`${inc.title}: ${inc.where}`, `${m.name} reported it cleared`, 'Kept it open', null);
        } });
    }
    return out;
  };

  // ------------------------------------------------------------------ map: officers, app users, reports
  HOOKS.draw = R => {
    const ctx = R.ctx, s = R.scale;
    for (const r of reports.values()) { // a flag where each open report came from, until it is dealt with
      if (r.status === 'dismissed' || r.status === 'resolved') continue;
      const m = r.msg; if (m.x == null) continue;
      drawFlag(ctx, s, m.x, m.y, `${KIND[m.kind] || m.kind} · ${SH.hhmm(m.at)}`, flagColor(m), r.status === 'new');
    }
    for (const t of tasks.values()) {
      if (['cleared', 'declined'].includes(t.status)) continue;
      const o = officers().find(p => p.from === t.msg.to);
      if (!o || o.x == null) continue;
      ctx.strokeStyle = '#1e3a8a'; ctx.lineWidth = 2 / s; ctx.setLineDash([6 / s, 5 / s]);
      ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(t.msg.x, t.msg.y); ctx.stroke(); ctx.setLineDash([]);
    }
    for (const c of citizens()) {
      if (c.x == null) continue;
      ctx.fillStyle = '#2a78d6'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 / s;
      ctx.beginPath(); ctx.arc(c.x, c.y, 5.5 / s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    for (const o of officers()) {
      if (o.x == null) continue;
      const k = 8 / s;
      ctx.fillStyle = busy(o) ? '#b45309' : '#1e3a8a'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 / s;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(o.x - k, o.y - k, 2 * k, 2 * k, 3 / s) : ctx.rect(o.x - k, o.y - k, 2 * k, 2 * k); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = `700 ${10 / s}px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('P', o.x, o.y + 0.5 / s);
      R.pill(o.name, o.x, o.y + 18 / s, '#fff', busy(o) ? '#b45309' : '#1e3a8a', 'center');
    }
  };

  // ------------------------------------------------------------------ every tick (~0.4 s)
  let lastTraffic = 0, lastPresence = 0, lastField = '';
  HOOKS.tick = () => {
    const sm = sim(); if (!sm || !CON) return;
    const now = Date.now();
    if (now - lastTraffic > 2000) {
      lastTraffic = now;
      const sp = [];
      for (const L of sm.linkList) { const p = Math.round(Math.min(1, L.meanSpeed / Math.max(L.vmax, 1)) * 100); if (p < 85) sp.push([L.id, p]); }
      const closed = sm.closures.filter(c => sm.t >= c.from && sm.t < c.until && !c.soft).flatMap(c => c.ids);
      HUB.send('traffic', { area: CON.area, clock: S.fmtClock(sm.t), sp, closed, controller: me.name });
    }
    if (now - lastPresence > 4000) { lastPresence = now; HUB.send('presence', { area: CON.area }); }
    for (const a of advs.values()) if (a.inc.done && !a.cleared) {
      a.cleared = true;
      HUB.send('advisory-clear', { advId: a.msg.advId, area: CON.area, text: `${a.inc.where}: open again (cleared ${clockNow()}).` });
    }
    // the field panel
    const offs = officers(), cits = citizens();
    const html = `<ul class="field">${offs.length ? offs.map(o => {
        const t = [...tasks.values()].find(t => t.msg.to === o.from && !['cleared', 'declined'].includes(t.status));
        return `<li><span class="dot-pol${t ? ' busy' : ''}">P</span><div><b>${esc(o.name)}</b><span>${esc(o.detail || '')}${t ? ` · ${esc(TASK_ST[t.status])}: ${esc(t.msg.title)}` : ' · free'}</span></div><button class="btn btn-sm btn-ghost" data-of="${esc(o.from)}">Show</button></li>`;
      }).join('') : '<li class="empty">No traffic police officer logged in for this area.</li>'}</ul>
      <p class="fnote">${cits.length} SAARTHI app user${cits.length === 1 ? '' : 's'} on the move in this area (blue dots). Open reports: ${[...reports.values()].filter(r => r.status === 'new').length}.</p>`;
    if (html !== lastField) { lastField = html; const el = document.querySelector('#c-field'); if (el) el.innerHTML = html; const n = document.querySelector('#c-fn'); if (n) n.textContent = offs.length + cits.length || ''; }
  };
})();
