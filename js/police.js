/* Traffic police app: the officer on the road.
 * Posted at a junction (the beat). Tasks from the control room arrive as push notifications: accept, ride there
 * (the position moves on the controller's map), mark it cleared; each step goes back to the control room.
 * The officer can ask the control room to hold a green on one road (the controller approves or declines and
 * the signal changes in the live twin), and report from the spot (crash, tow truck, backup). */
(function () {
  'use strict';
  const HUB = window.SAARTHI_HUB, SH = window.SAARTHI_SHELL, FMk = window.SAARTHI_FIELDMAP;
  const me = HUB.require('police'), esc = SH.esc;
  const $ = s => document.querySelector(s);
  const GENERIC = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|service) road\b|^unnamed|^junction /i;

  const FM = new FMk.FieldMap($('#o-cv'), me.area), sim = FM.sim;
  window.SAARTHI_POLICE = { FM, sim }; // for the assistant (road names of this map)
  FM.meColor = '#1e3a8a';
  const cleanRoad = n => (!n || GENERIC.test(n) ? 'side road' : n);

  // Beats: the signals and the named junctions of the area.
  const beats = [];
  { const seen = new Set();
    for (const j of sim.junctions.filter(j => j.sig).concat(sim.isects)) {
      const c = j.sig ? sim.ctrl(j) : j, name = sim.jName(c);
      if (seen.has(name) || GENERIC.test(name) || /^\w+ road /.test(name)) continue;
      seen.add(name); beats.push({ id: c.id, name, x: c.x, y: c.y, sig: !!c.sig });
      if (beats.length >= 14) break;
    } }
  const st = { beat: beats[0], x: beats[0] ? beats[0].x : 0, y: beats[0] ? beats[0].y : 0, mul: 1 };
  const tasks = new Map();     // taskId -> { msg, status }
  const advs = new Map();
  const reqs = new Map();      // reqId -> { msg, reply }
  const myReports = new Map(); // reportId -> { msg, updates: [] }
  let tab = 'tasks', unreadT = 0, unreadA = 0, report = { kind: 'info', road: null };

  $('#o-av').textContent = me.name.replace(/^(Const\.|SI|HC|ASI|Insp\.)\s*/, '').split(' ').map(w => w[0]).join('').slice(0, 2);
  $('#o-name').textContent = me.name;
  setInterval(() => { $('#p-time').textContent = new Date().toTimeString().slice(0, 5); }, 1000);

  const current = () => [...tasks.values()].filter(t => !['cleared', 'declined'].includes(t.status)).sort((a, b) => a.msg.at - b.msg.at)[0] || null;
  function setStatus(t, status, note) {
    t.status = status;
    HUB.send('task-status', { taskId: t.msg.taskId, status, note: note || '', incId: t.msg.incId });
    render();
  }
  function header() {
    const t = current();
    $('#o-beat').textContent = `Beat: ${st.beat ? st.beat.name : '—'}`;
    const el = $('#o-state');
    el.textContent = t ? (t.status === 'sent' ? 'New task' : t.status === 'accepted' ? 'On the way' : 'On scene') : 'On duty · free';
    el.classList.toggle('busy', !!t);
  }
  function badges() {
    $('#o-tn').hidden = !unreadT; $('#o-tn').textContent = unreadT;
    $('#o-an').hidden = !unreadA; $('#o-an').textContent = unreadA;
  }

  // ------------------------------------------------------------------ messages
  HUB.on('task', m => {
    if (m.to !== me.id || tasks.has(m.taskId)) return;
    tasks.set(m.taskId, { msg: m, status: 'sent' });
    unreadT++; badges();
    SH.notify({ app: 'SAARTHI · Control room', title: `New task: ${m.title}`, body: `${m.where}${m.note ? ' · ' + m.note : ''}`, kind: 'crit', ms: 20000,
      actions: [{ label: 'Accept', fn: () => { const t = tasks.get(m.taskId); if (t.status === 'sent') setStatus(t, 'accepted'); showTab('tasks'); } }, { label: 'View', fn: () => showTab('tasks') }] });
    render();
  });
  HUB.on('signal-reply', m => {
    if (m.to !== me.id) return;
    const q = reqs.get(m.reqId); if (q) q.reply = m;
    SH.notify({ app: 'SAARTHI · Control room', title: m.ok ? 'Signal request approved' : 'Signal request declined', body: m.text, kind: m.ok ? 'ok' : 'warn', ms: 10000 });
    render();
  });
  HUB.on('advisory', m => {
    if (m.area !== me.area || advs.has(m.advId)) return;
    advs.set(m.advId, { msg: m });
    unreadA++; badges();
    HUB.send('receipt', { advId: m.advId, where: 'police' }); // the control room sees which officers of the area got it
    SH.notify({ app: 'SAARTHI · Advisory in your area', title: m.title, body: `Sent to drivers at that location: ${m.body}`, kind: 'warn', ms: 9000 });
    FM.marks = [...advs.values()].filter(a => !a.cleared).map(a => ({ ids: a.msg.ids, color: 'rgba(240,140,0,0.45)' }));
    render();
  });
  HUB.on('advisory-clear', m => { const a = advs.get(m.advId); if (a) { a.cleared = true; a.text = m.text; } FM.marks = [...advs.values()].filter(a => !a.cleared).map(a => ({ ids: a.msg.ids, color: 'rgba(240,140,0,0.45)' })); render(); });
  HUB.on('report-update', m => {
    if (m.to !== me.id) return;
    const r = myReports.get(m.reportId); if (r) r.updates.push(m);
    SH.notify({ app: 'SAARTHI · Control room', title: 'Reply to your report', body: m.text, kind: 'ok', ms: 10000 });
    render();
  });
  HUB.on('reset', () => { tasks.clear(); advs.clear(); reqs.clear(); myReports.clear(); FM.marks = []; unreadA = unreadT = 0; badges(); render(); });
  // what came before this app opened
  const done = new Map(HUB.history('task-status').map(m => [m.taskId, m.status]));
  for (const m of HUB.history('task')) if (m.to === me.id) tasks.set(m.taskId, { msg: m, status: done.get(m.taskId) || 'sent' });
  const cleared = new Set(HUB.history('advisory-clear').map(m => m.advId));
  for (const m of HUB.history('advisory')) if (m.area === me.area && Date.now() - m.at < 3 * 3600e3) advs.set(m.advId, { msg: m, cleared: cleared.has(m.advId) });
  FM.marks = [...advs.values()].filter(a => !a.cleared).map(a => ({ ids: a.msg.ids, color: 'rgba(240,140,0,0.45)' }));

  // ------------------------------------------------------------------ sheets
  const opt = (v, t, s) => `<option value="${esc(v)}"${s ? ' selected' : ''}>${esc(t)}</option>`;
  const KINDS = [['info', '📣', 'Info for control room'], ['crash', '💥', 'Crash'], ['tow', '🚛', 'Tow truck needed'], ['backup', '🚓', 'Need backup'], ['signal', '🔴', 'Signal fault'], ['parking', '🅿️', 'Illegal parking'], ['waterlogging', '🌊', 'Waterlogging']];
  const nearJ = () => sim.junctions.filter(j => j.sig).map(j => sim.ctrl(j)).filter((j, i, a) => a.indexOf(j) === i)
    .sort((a, b) => Math.hypot(a.x - st.x, a.y - st.y) - Math.hypot(b.x - st.x, b.y - st.y)).slice(0, 6);
  let sigSel = null;

  function render() {
    header();
    const el = $('#o-sheet');
    if (tab === 'tasks') {
      unreadT = 0; badges();
      const t = current(), past = [...tasks.values()].filter(x => x !== t).sort((a, b) => b.msg.at - a.msg.at).slice(0, 5);
      const steps = ['sent', 'accepted', 'arrived', 'cleared'];
      const k = t ? steps.indexOf(t.status) : -1, dist = t ? Math.hypot(t.msg.x - st.x, t.msg.y - st.y) : 0;
      el.innerHTML = (t ? `<div class="taskcard"><div class="k">Task from the control room · ${SH.hhmm(t.msg.at)}</div><b>${esc(t.msg.title)}</b>
          <p>${esc(t.msg.where)}${t.msg.note ? ` · ${esc(t.msg.note)}` : ''}<br>Sent by ${esc(t.msg.name || 'control room')} · ${Math.round(dist)} m away</p>
          <div class="steps">${steps.slice(1).map((s, i) => `<span class="${i < k ? 'on' : ''}"></span>`).join('')}</div>
          ${t.status === 'sent' ? '<div class="btnrow"><button class="btn btn-primary" data-s="accepted">Accept</button><button class="btn btn-ghost" data-s="declined">Can\'t take it</button></div>'
            : t.status === 'accepted' ? `<p class="muted2">Riding there… you will be marked on scene when you arrive.</p><div class="btnrow"><button class="btn btn-sm${st.mul > 1 ? ' btn-primary' : ''}" id="o-fast">${st.mul > 1 ? 'Demo speed 5×' : 'Real time'}</button><button class="btn btn-sm btn-ghost" data-s="arrived">I'm there</button></div>`
            : `<label class="muted2">Note for the control room (optional)<input id="o-note" maxlength="100" placeholder="e.g. vehicles moved to the side, tow called"></label><button class="btn btn-primary" data-s="cleared">Cleared: road open</button>`}
        </div>` : '<h3>No task right now</h3><p class="muted2">You are on duty at your beat. New tasks from the control room arrive here as a notification.</p>')
        + `<label>My beat<select id="o-beat-sel">${beats.map(b => opt(b.id, b.name + (b.sig ? ' (signal)' : ''), st.beat && b.id === st.beat.id)).join('')}</select></label>`
        + (past.length ? `<ul class="feed">${past.map(x => `<li class="done"><div class="h"><span>${esc(x.msg.where)}</span><span>${SH.hhmm(x.msg.at)}</span></div><b>${esc(x.msg.title)}</b><p>${x.status === 'cleared' ? 'Cleared' : x.status === 'declined' ? 'Declined' : x.status}</p></li>`).join('')}</ul>` : '');
      el.querySelectorAll('button[data-s]').forEach(b => b.addEventListener('click', () => setStatus(t, b.dataset.s, ($('#o-note') || {}).value)));
      const f = $('#o-fast'); if (f) f.addEventListener('click', () => { st.mul = st.mul > 1 ? 1 : 5; render(); });
      $('#o-beat-sel').addEventListener('change', e => { const b = beats.find(x => x.id === e.target.value); st.beat = b; if (!current()) { st.x = b.x; st.y = b.y; FM.follow = true; } render(); });
    } else if (tab === 'signal') {
      const js = nearJ();
      if (!sigSel || !js.includes(sim.nodes[sigSel])) sigSel = js[0] && js[0].id;
      const j = sim.nodes[sigSel];
      const mine = [...reqs.values()].sort((a, b) => b.msg.at - a.msg.at).slice(0, 4);
      el.innerHTML = `<h3>Ask the control room for a green</h3>
        ${js.length ? `<label>Signal<select id="s-j">${js.map(x => opt(x.id, `${sim.jName(x)} · ${Math.round(Math.hypot(x.x - st.x, x.y - st.y))} m`, x.id === sigSel)).join('')}</select></label>
        <label>Hold green for<select id="s-a">${j.approaches.map((a, i) => opt(i, `${cleanRoad(a.name)} (from ${a.approach})`)).join('')}</select></label>
        <div class="row2"><label>For<select id="s-m">${[2, 5, 10].map(m => opt(m, `${m} min`, m === 5)).join('')}</select></label>
        <label>Why<select id="s-r">${['Long queue backing up', 'Escorting an ambulance / VIP', 'Crash nearby, clearing traffic', 'Taking manual control'].map(r => opt(r, r)).join('')}</select></label></div>
        <button class="btn btn-primary" id="s-send">Send request</button>` : '<p class="muted2">No traffic signal in this area.</p>'}
        ${mine.length ? `<ul class="feed" style="margin-top:12px">${mine.map(q => `<li class="${q.reply ? 'done' : ''}"><div class="h"><span>${esc(q.msg.jName)}</span><span>${SH.hhmm(q.msg.at)}</span></div><b>Green for ${esc(q.msg.approach)}, ${q.msg.mins} min</b><p>${q.reply ? esc(q.reply.text) : 'Waiting for the control room…'}</p></li>`).join('')}</ul>` : ''}`;
      const sj = $('#s-j');
      if (sj) {
        sj.addEventListener('change', e => { sigSel = e.target.value; render(); });
        $('#s-send').addEventListener('click', () => {
          const i = +$('#s-a').value, a = j.approaches[i];
          const m = HUB.send('signal-request', { reqId: `sig-${Date.now().toString(36)}`, j: j.id, jName: sim.jName(j), i, approach: cleanRoad(a.name) + ` (from ${a.approach})`, mins: +$('#s-m').value, reason: $('#s-r').value });
          reqs.set(m.reqId, { msg: m, reply: null });
          SH.notify({ app: 'SAARTHI', title: 'Request sent to the control room', body: `${m.approach} at ${m.jName}, ${m.mins} min`, kind: 'ok', ms: 5000, sound: false });
          render();
        });
      }
    } else if (tab === 'report') {
      const roads = nearbyRoads();
      if (!roads.some(L => L.id === report.road)) report.road = roads[0] && roads[0].id;
      const info = report.kind === 'info';
      const mine = [...myReports.values()].sort((a, b) => b.msg.at - a.msg.at).slice(0, 4);
      el.innerHTML = `<h3>Send to the control room</h3>
        <div class="kinds">${KINDS.map(([k, ic, t]) => `<button data-k="${k}" class="${report.kind === k ? 'on' : ''}"><span>${ic}</span>${t}</button>`).join('')}</div>
        <label>Road<select id="r-road">${roads.map(L => `<option value="${esc(L.id)}"${L.id === report.road ? ' selected' : ''}>${esc(roadLabel(L))}</option>`).join('')}</select></label>
        <label>${info ? 'What should drivers know?' : 'Details (optional)'}<input id="r-note" maxlength="140" placeholder="${info ? 'e.g. water under the underpass, send traffic via Sector 18' : 'e.g. truck broken down, both lanes'}"></label>
        <button class="btn btn-primary" id="r-send">Send to the control room</button>
        <p class="muted2" style="margin-top:6px">The controller can turn it into an advisory for drivers at that location. You are told when it goes out.</p>
        ${mine.length ? `<ul class="feed" style="margin-top:10px">${mine.map(r => `<li><div class="h"><span>${esc(r.msg.where)}</span><span>${SH.hhmm(r.msg.at)}</span></div><b>${esc((KINDS.find(k => k[0] === r.msg.kind) || [])[2] || r.msg.kind)}</b><p>${esc(r.updates.length ? r.updates[r.updates.length - 1].text : 'Sent. Waiting for the control room.')}</p></li>`).join('')}</ul>` : ''}`;
      el.querySelectorAll('button[data-k]').forEach(b => b.addEventListener('click', () => { report.kind = b.dataset.k; render(); }));
      $('#r-road').addEventListener('change', e => { report.road = e.target.value; });
      $('#r-send').addEventListener('click', () => {
        const L2 = sim.links[$('#r-road').value] || nearestLink(), note = $('#r-note').value.trim();
        if (info && !note) { $('#r-note').focus(); return; }
        const [x, y] = window.SAARTHI.lanePoint(L2, 0, L2.length / 2);
        const m = HUB.send('report', { reportId: `rep-${Date.now().toString(36)}`, kind: report.kind, where: cleanRoad(L2.name), link: L2.id, x, y, note });
        myReports.set(m.reportId, { msg: m, updates: [] });
        SH.notify({ app: 'SAARTHI', title: 'Sent to the control room', body: 'It is in their Needs attention list now.', kind: 'ok', ms: 5000, sound: false });
        render();
      });
    } else {
      unreadA = 0; badges();
      const list = [...advs.values()].sort((a, b) => b.msg.at - a.msg.at);
      el.innerHTML = `<h3>Advisories sent to the public</h3><ul class="feed">${list.length ? list.map(a => `<li class="${a.cleared ? 'done' : ''}"><div class="h"><span>${esc(a.msg.where)}</span><span>${SH.hhmm(a.msg.at)}</span></div><b>${esc(a.msg.title)}</b><p>${esc(a.cleared ? a.text : a.msg.body)}</p></li>`).join('') : '<li class="empty">None in force.</li>'}</ul>`;
    }
  }
  // the named roads within ~400 m, nearest first (one entry per road and direction)
  function nearbyRoads() {
    const out = [];
    for (const L of sim.linkList) {
      if ((L.kind && L.kind !== 'road') || !L.name || GENERIC.test(L.name)) continue;
      let d = Infinity; for (const [x, y] of L.pts) d = Math.min(d, Math.hypot(x - st.x, y - st.y));
      if (d < 400) out.push({ L, d });
    }
    out.sort((a, b) => a.d - b.d);
    const seen = new Set(), list = [];
    for (const { L } of out) { const k = roadLabel(L); if (!seen.has(k)) { seen.add(k); list.push(L); } }
    return list.length ? list.slice(0, 8) : [nearestLink()];
  }
  function roadLabel(L) {
    const to = sim.nodes[L.to], j = to && to.type !== 'X' ? sim.jName(to) : '';
    const other = j.split(' × ').filter(n => n !== L.name).join(' × ');
    return `${cleanRoad(L.name)}${other && !GENERIC.test(other) ? ` → towards ${other}` : ''}`;
  }
  function nearestLink() {
    let best = null, bd = Infinity;
    for (const L of sim.linkList) {
      if (L.kind && L.kind !== 'road') continue;
      for (const [x, y] of L.pts) { const d = Math.hypot(x - st.x, y - st.y); if (d < bd) { bd = d; best = L; } }
    }
    return best;
  }
  function showTab(t) {
    tab = t;
    document.querySelectorAll('#o-tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
    render();
  }
  $('#o-tabs').addEventListener('click', e => { const b = e.target.closest('button[data-t]'); if (b) showTab(b.dataset.t); });
  $('#z-in').addEventListener('click', () => { FM.follow = false; FM.zoom(1.4); });
  $('#z-out').addEventListener('click', () => { FM.follow = false; FM.zoom(1 / 1.4); });
  $('#z-me').addEventListener('click', () => { FM.follow = true; });

  // ------------------------------------------------------------------ moving, presence
  const RIDE = 8; // m/s on a motorcycle through traffic
  let lastT = performance.now(), lastPres = 0;
  let lastRaf = 0;
  function frame(now, bg) {
    if (!bg) lastRaf = now;
    const dt = Math.min(bg ? 2 : 0.5, (now - lastT) / 1000); lastT = now;
    const t = current();
    FM.target = t ? [t.msg.x, t.msg.y] : null;
    if (t && t.status === 'accepted') {
      const dx = t.msg.x - st.x, dy = t.msg.y - st.y, d = Math.hypot(dx, dy), step = RIDE * st.mul * dt;
      if (d <= step + 8) { st.x = t.msg.x; st.y = t.msg.y; setStatus(t, 'arrived'); }
      else { st.x += dx / d * step; st.y += dy / d * step; }
    }
    FM.me = [st.x, st.y];
    FM.extra = (ctx, R) => { if (FM.target) { ctx.strokeStyle = '#1e3a8a'; ctx.lineWidth = 2.5 / R.scale; ctx.setLineDash([7 / R.scale, 5 / R.scale]); ctx.beginPath(); ctx.moveTo(st.x, st.y); ctx.lineTo(FM.target[0], FM.target[1]); ctx.stroke(); ctx.setLineDash([]); } };
    if (!bg) FM.draw(now);
    if (now - lastPres > 2500) { lastPres = now; HUB.send('presence', { x: st.x, y: st.y, detail: st.beat ? `beat ${st.beat.name}` : '', status: t ? t.status : 'free' }); }
    if (!bg) requestAnimationFrame(frame);
  }
  // keeps moving (and telling the control room where it is) while the tab is behind another window
  setInterval(() => { if (performance.now() - lastRaf > 1500) frame(performance.now(), true); }, 1000);
  window.addEventListener('beforeunload', () => HUB.send('bye', {}));
  SH.askPermission();
  render();
  requestAnimationFrame(frame);
})();
