/* Citizen app: a commuter's SAARTHI app.
 *
 * Where you are comes from the phone's location (GPS). Outside the area of the demo, or with location refused,
 * the app uses a demo location on the map, and a tap on the map moves it. You only choose where you are going.
 * The route SAARTHI gives is not the usual shortest one: it goes round roads with an advisory, closed roads and
 * jams, using the live speed of every road from the control room; the sheet says what it is avoiding.
 * On the trip, the position moves along the route at the live speed of each road. When the control room sends an
 * advisory for a road on the rest of the route, SAARTHI re-plans at once: the new route is shown, the given-up
 * part in red, and the notification says what changed (with "Keep my old route" to undo). The control room is
 * told it was delivered, opened and what was chosen. An advisory near you (within 500 m) but not on your route
 * comes as information. Reports from the road go to the controller's Needs attention list. */
(function () {
  'use strict';
  const HUB = window.SAARTHI_HUB, SH = window.SAARTHI_SHELL, S = window.SAARTHI, FMk = window.SAARTHI_FIELDMAP;
  const me = HUB.require('citizen'), esc = SH.esc;
  const $ = s => document.querySelector(s);
  const GENERIC = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|service) road\b|^unnamed|^underpass$/i;

  const FM = new FMk.FieldMap($('#c-cv'), me.area), sim = FM.sim, net = sim.net;
  const roadName = id => { const L = sim.links[id]; return !L || !L.name || GENERIC.test(L.name) ? 'a side road' : L.name; };
  const roadsOf = ids => { const out = []; for (const id of ids) { const n = roadName(id); if (n !== 'a side road' && out[out.length - 1] !== n) out.push(n); } return out; };
  const len = ids => ids.reduce((s, id) => s + sim.links[id].length, 0);
  const roads = sim.linkList.filter(L => !L.kind || L.kind === 'road');

  // ------------------------------------------------------------------ header
  $('#c-av').textContent = me.name.split(' ').map(w => w[0]).join('').slice(0, 2);
  $('#c-hi').textContent = `Hi ${me.name.split(' ')[0]}`;
  setInterval(() => {
    $('#p-time').textContent = new Date().toTimeString().slice(0, 5);
    const t = FM.traffic();
    $('#c-ctl').textContent = t && Date.now() - t.at < 10000 ? `Live traffic · control room online · ${SH.AREA(me.area)}` : `${SH.AREA(me.area)} · control room offline (no live traffic)`;
  }, 1000);

  // ------------------------------------------------------------------ where to: places in the area
  // Landmarks on the map (hospitals, metro), named crossings, and the roads leaving the area.
  const dests = [];
  { const seen = new Set();
    for (const l of (net.labels || []).filter(l => !l.offmap && (l.kind === 'hospital' || l.kind === 'metro'))) {
      if (seen.has(l.text)) continue; seen.add(l.text);
      const sn = snap([l.x, l.y]); if (sn) dests.push({ key: `p:${l.text}`, group: 'Places', name: `${l.text}${l.kind === 'metro' ? ' metro' : ''}`, node: sim.links[sn.id].to, xy: [l.x, l.y] });
    }
    for (const j of sim.isects) {
      const n = sim.jName(j), pair = n.split(' × ').sort().join('|'); // one entry per crossing, whichever road is named first
      if (!/ × /.test(n) || GENERIC.test(n) || seen.has(pair)) continue; seen.add(pair);
      dests.push({ key: `j:${j.id}`, group: 'Crossings', name: n.replace(' × ', ' & '), node: j.id, xy: [j.x, j.y] });
    }
    for (const x of sim.externals.filter(x => x.exit && x.name && !/^(Motorway|Trunk|Primary|Secondary|Tertiary) road/.test(x.name)))
      dests.push({ key: `x:${x.id}`, group: 'Leaving the area', name: x.name.replace(/ \((\w+)\)$/, (_, d) => ` (towards ${d})`), node: x.id, xy: [x.x, x.y] });
  }
  const destOf = k => dests.find(d => d.key === k);

  // ------------------------------------------------------------------ where you are
  // The nearest road to a point: which road, how far along it, and the point on it.
  function snap(xy) {
    let best = null;
    for (const L of roads) {
      let along = 0, total = 0;
      for (let k = 0; k + 1 < L.pts.length; k++) total += Math.hypot(L.pts[k + 1][0] - L.pts[k][0], L.pts[k + 1][1] - L.pts[k][1]);
      for (let k = 0; k + 1 < L.pts.length; k++) {
        const [ax, ay] = L.pts[k], [bx, by] = L.pts[k + 1], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
        const u = Math.max(0, Math.min(1, ((xy[0] - ax) * dx + (xy[1] - ay) * dy) / l2)), d = Math.hypot(xy[0] - ax - u * dx, xy[1] - ay - u * dy);
        if (!best || d < best.d) best = { id: L.id, d, s: (along + u * Math.sqrt(l2)) / (total || 1) * L.length };
        along += Math.sqrt(l2);
      }
    }
    if (best) best.s = Math.max(1, Math.min(sim.links[best.id].length - 2, best.s));
    return best;
  }
  // the phone's latitude / longitude on this map (the same projection as the map tiles and tools/osm-import.js)
  function toXY(lat, lon) {
    const [lat0, lon0] = net.center, kx = Math.cos(lat0 * Math.PI / 180) * 111320;
    return [(lon - lon0) * kx + net.size.w / 2, -(lat - lat0) * 110540 + net.size.h / 2];
  }
  const here = { id: null, s: 0, src: 'demo', note: 'Finding your location…' };
  function setHere(xy, src, note) {
    const sn = snap(xy); if (!sn) return;
    Object.assign(here, { id: sn.id, s: sn.s, src, note });
    if (!trip.on) plan();
  }
  function demoHere(note) {
    // a demo location: a busy main road at the edge of the area, so a trip crosses it
    // Film City: Dadri Road (NW edge). The demo trip from there to Tulsi Marg runs through the known closure site
    // "Lt. Vijyant Thapar Marg at Tulsi Marg", and when the car comes within 500 m of it a way round is still ahead.
    const DEMO_START = { fco: 'X4' }[me.area];
    const x = (DEMO_START && sim.nodes[DEMO_START]) || sim.externals.find(x => x.entry && /DND|Dadri|Expressway|Marg/.test(x.name || '')) || sim.externals.find(x => x.entry);
    Object.assign(here, { id: x.entry.id, s: Math.min(30, x.entry.length / 2), src: 'demo', note });
    if (!trip.on) plan();
  }
  function locate() {
    if (!navigator.geolocation) return demoHere('Location not available on this device: demo location. Tap the map to move it.');
    here.note = 'Finding your location…'; render();
    navigator.geolocation.getCurrentPosition(p => {
      const xy = toXY(p.coords.latitude, p.coords.longitude), sn = snap(xy);
      const inside = xy[0] >= 0 && xy[1] >= 0 && xy[0] <= net.size.w && xy[1] <= net.size.h && sn && sn.d < 400;
      if (inside) setHere(xy, 'gps', `Your location (GPS, ±${Math.round(p.coords.accuracy)} m)`);
      else demoHere(`You are not in ${SH.AREA(me.area)} right now, so the app uses a demo location. Tap the map to move it.`);
      render();
    }, () => { demoHere('Location not allowed: demo location. Tap the map to move it.'); render(); }, { timeout: 6000, maximumAge: 60000 });
  }
  // places to start a trip from: the roads into the area, crossings, landmarks
  function startPlaces() {
    const out = sim.externals.filter(x => x.entry && x.name && !/^(Motorway|Trunk|Primary|Secondary|Tertiary) road/.test(x.name))
      .map(x => ({ key: 's:' + x.id, group: 'Start of a road into the area', name: x.name.replace(/ \((\w+)\)$/, (_, d) => ` (${d} edge)`), link: x.entry.id }));
    for (const d of dests) if (d.group !== 'Leaving the area') out.push({ key: 's' + d.key, group: d.group, name: d.name, xy: d.xy });
    return out;
  }
  function startAt(p) {
    if (p.link) { Object.assign(here, { id: p.link, s: Math.min(30, sim.links[p.link].length / 2), src: 'map', note: `Starting at ${p.name}.` }); plan(); }
    else setHere(p.xy, 'map', `Starting at ${p.name}.`);
    FM.follow = true;
  }
  FM.onTap = (x, y) => { if (trip.on) return; setHere([x, y], 'map', 'Set on the map'); FM.follow = true; render(); };

  // ------------------------------------------------------------------ routes that avoid problems
  // What SAARTHI goes round: every road with an advisory in force, closed roads, and roads at a crawl.
  function problems() {
    const out = new Map(), t = FM.traffic();
    for (const a of advs.values()) if (!a.cleared) for (const id of a.msg.ids) out.set(id, { why: 'advisory', text: a.msg.title });
    if (t) {
      for (const id of t.closed || []) out.set(id, { why: 'closed', text: `${roadName(id)} closed` });
      for (const [id, p] of t.sp) if (p < 20 && !out.has(id)) out.set(id, { why: 'jam', text: `jam on ${roadName(id)}` });
    }
    return out;
  }
  const ff = O => O.length / O.vmax + (O.from[0] === 'J' ? 8 : 2);
  // the usual way: shortest at normal speeds, as a map without live information would give it
  const usual = (from, node) => sim.shortest(from, node, ff);
  // SAARTHI's way: live speeds, and the problems above left out (if there is any way round at all)
  function smart(from, node) {
    const bad = problems();
    const live = O => O.length / Math.max(FM.speedOf(O.id), 1.5) + (O.from[0] === 'J' ? 8 : 2);
    // never through a closed road or an advisory if there is any way round; a jam only costs time (it can be the way round)
    const hard = O => bad.has(O.id) && bad.get(O.id).why !== 'jam';
    return sim.shortest(from, node, O => (bad.has(O.id) ? Infinity : live(O)))
      || sim.shortest(from, node, O => (hard(O) ? Infinity : live(O)))
      || sim.shortest(from, node, live);
  }
  const ttOf = (ids, s0) => ids.reduce((t, id, k) => { const L = sim.links[id], v = FM.speedOf(id); return t + (k === 0 ? L.length - (s0 || 0) : L.length) / (v || 0.5); }, 0);
  function avoided(route, plain) {
    if (!plain || !route) return [];
    const bad = problems(), mine = new Set(route), out = [], seen = new Set();
    for (const id of plain) if (!mine.has(id) && bad.has(id)) { const p = bad.get(id); if (!seen.has(p.text)) { seen.add(p.text); out.push(p); } }
    return out;
  }

  const trip = { dest: null, route: null, plain: null, i: 0, s: 0, on: false, done: false, mul: 1, id: null };
  const advs = new Map();      // advId -> { msg, hit, where, choice, cleared, notified, shown }
  const myReports = new Map(); // reportId -> { msg, updates: [] }
  let unread = 0, tab = 'trip';

  // Plan from where you are to the chosen place (before setting off).
  function plan() {
    const d = destOf(trip.dest);
    if (!here.id || !d) { trip.route = null; FM.route = null; return; }
    // the route before setting off: the normal main-road route, round any advisory or closure in force (not round
    // second-by-second jams, so the same trip gives the same route); live traffic drives the suggestions on the way
    const bad = problems(), hard = O => (bad.has(O.id) && bad.get(O.id).why !== 'jam' ? Infinity : ff(O));
    trip.route = usual(here.id, d.node); trip.plain = trip.route;
    trip.i = 0; trip.s = here.s; trip.done = false;
    FM.route = trip.route; FM.routeFrom = 0; FM.alt = null; FM.old = null; trip.suggest = null; trip.dismissed = null; trip.wait = false; trip.taken = null;
    checkAll(true);
  }
  function position() {
    if (trip.on && trip.route) { const id = trip.route[Math.min(trip.i, trip.route.length - 1)]; return { id, xy: FM.point(id, trip.s) }; }
    return here.id ? { id: here.id, xy: FM.point(here.id, here.s) } : null;
  }
  function eta() { return trip.route ? ttOf(trip.route.slice(trip.i), trip.s) : 0; }
  const etaText = t => { const e = t == null ? eta() : t; return !isFinite(e) ? 'road closed' : `${Math.max(1, Math.round(e / 60))} min`; };
  function closedAhead() {
    const t = FM.traffic();
    if (!t || !t.closed || !trip.route) return null;
    const next = trip.route[trip.i + 1];
    return next && t.closed.includes(next) ? next : null;
  }
  // each trip's start, re-routes and end go into the database (citizen table)
  const logTrip = status => HUB.send('trip', { tripId: trip.id, status, from: here.id, to: trip.dest, fromName: `My location (${roadName(trip.route ? trip.route[0] : here.id)})`, toName: (destOf(trip.dest) || {}).name, km: +(len(trip.route || []) / 1000).toFixed(1) });

  // On the trip: a better way from where I am, round the problems, as a SUGGESTION (the route does not change
  // until the citizen takes it). Returns it, or null when the current route is already the best.
  function suggestion() {
    const d = destOf(trip.dest); if (!d || !trip.route) return null;
    const from = trip.route[trip.i], rest = trip.route.slice(trip.i), r = smart(from, d.node);
    if (!r || r.join() === rest.join()) return null;
    const bad = problems();
    const restBad = rest.slice(1).find(id => bad.has(id)), before = ttOf(rest, trip.s), after = ttOf(r, trip.s);
    if (!restBad && after > before - 60) return null;                    // nothing wrong ahead and not a minute quicker
    const serious = rest.slice(1).some(id => bad.has(id) && bad.get(id).why !== 'jam'); // an advisory or a closed road ahead
    if (!serious && after > before - 120) return null;                   // only a jam: worth it only if 2 min quicker
    if (r.slice(1).some(id => bad.has(id) && bad.get(id).why !== 'jam') && after >= before) return null; // no cleaner way
    // name the roads the suggested way switches to (not other sections of roads the route already uses)
    let k = 0; while (k < r.length && r[k] === rest[k]) k++; // where the suggested way splits off
    const via = roadsOf(r.slice(Math.max(0, k - 1)));
    return { r, before, after, via: (via.length ? via : roadsOf(r)).slice(0, 3), why: restBad ? bad.get(restBad) : null, from };
  }
  // show a suggestion on the map (dashed green) and on the trip screen until the citizen decides
  function offer(sg, adv) {
    // the advisory it answers (also when it was raised by the closed road itself): the control room is told the choice
    adv = adv || [...advs.values()].find(a => !a.cleared && !a.choice && trip.route && trip.route.slice(trip.i).some(id => a.msg.ids.includes(id))) || null;
    trip.suggest = sg ? Object.assign(sg, { adv }) : null; FM.alt = sg ? sg.r : null;
    trip.wait = !!(trip.on && sg && adv && adv.notified); // only once the citizen has been told (never a silent stop) // an advisory's way round on the trip: the car waits at the turn until the citizen chooses
    render();
  }
  // minutes until an advisory's closure reopens (its "until" time on the wall clock), or null
  function reopensIn(a) {
    const u = a && a.msg.untilClock; if (!u) return null;
    const mins = c => { const [h, m] = c.split(':').map(Number); return h * 60 + m; };
    let len = a.msg.sentClock ? mins(u) - mins(a.msg.sentClock) : 60; if (len < 0) len += 1440;
    return Math.max(1, Math.round(len - (Date.now() - a.msg.at) / 60000));
  }
  // What the suggested way saves, honestly. A closed road: against carrying on to the closure and going round from
  // there (or turning back). A jam: against the slower route. { secs, text }
  function saving(sg, a) {
    if (!sg || !trip.route) return null;
    const rest = trip.route.slice(trip.i);
    if (a && a.msg.kind === 'closure') {
      const ids = new Set(a.msg.ids), k = rest.findIndex(id => ids.has(id)), d = destOf(trip.dest);
      if (k < 1 || !d) return null;
      const toBar = ttOf(rest.slice(0, k), trip.s);
      const live = O => (ids.has(O.id) ? Infinity : O.length / Math.max(FM.speedOf(O.id), 1.5) + (O.from[0] === 'J' ? 8 : 2));
      const fromBar = sim.shortest(rest[k - 1], d.node, live);
      const late = fromBar ? toBar + ttOf(fromBar.slice(1)) : 2 * toBar + sg.after; // no way on from the closure: back the way you came
      if (late - sg.after >= 60) return { secs: late - sg.after, text: fromBar ? 'than driving up to the closure and going round from there' : 'than driving up to the closure and turning back' };
      // the way round splits off right at the closure: no real saving, so say how it compares with the usual time
      const usual = rest.reduce((t, id, n) => { const L = sim.links[id], v = ids.has(id) ? L.vmax * 0.9 : FM.speedOf(id); return t + (n === 0 ? L.length - trip.s : L.length) / Math.max(v, 0.5); }, 0);
      const extra = sg.after - usual;
      return { secs: 0, text: extra > 30 ? `only ${dur(extra)} more than your usual way, and you avoid the closed road` : 'about the same time as your usual way, and you avoid the closed road' };
    }
    return sg.before > sg.after ? { secs: sg.before - sg.after, text: `than your route (${etaText(sg.before)})` } : null;
  }
  const dur = t => (t < 60 ? `${Math.max(10, Math.round(t / 10) * 10)} s` : `${Math.round(t / 60)} min`);
  const savedLine = sv => (!sv ? '' : sv.secs ? `⏱ Saves about ${dur(sv.secs)} ${sv.text}` : `⏱ ${sv.text[0].toUpperCase()}${sv.text.slice(1)}`);
  // the advisory's reason and road, in one line ("Waterlogging: X closed to traffic until 16:02.") without the controller's notes for other drivers
  const firstLine = a => a.msg.body.split('\n')[0];
  // the roads the way round takes, without the closed road's own name (so it never reads as "go via the flooded road")
  const viaOf = (sg, a) => { const no = new Set(a ? roadsOf(a.msg.ids) : []), v = sg.via.filter(n => !no.has(n)); return (v.length ? v : sg.via).join(', ') || 'the way round'; };
  function takeSuggestion() {
    let sg = trip.suggest;
    if (!sg || trip.route.indexOf(sg.from, trip.i) < 0) { // moved on since: the way round from here, if there still is one
      const adv = sg && sg.adv; sg = suggestion(); if (sg) sg.adv = adv;
    }
    if (!sg || !trip.route) { offer(null); SH.notify({ app: 'SAARTHI', title: 'No way round from here', body: 'You are past the last turn that avoids it. Keep going and follow the police at the closure.', kind: 'ok', ms: 8000 }); return; }
    const i = trip.route.indexOf(sg.from, trip.i); if (i < 0) { offer(null); return; }
    const rest = trip.route.slice(i), dropped = rest.filter(id => !sg.r.includes(id));
    const tAdv = sg.adv || advFor(dropped); trip.taken = { ids: dropped, via: viaOf(sg, tAdv), sv: saving(sg, tAdv) };
    trip.route = trip.route.slice(0, i).concat(sg.r); FM.route = trip.route;
    FM.old = dropped.length ? dropped : null;
    clearTimeout(takeSuggestion.t); takeSuggestion.t = setTimeout(() => { FM.old = null; }, 20000);
    if (trip.id) logTrip('rerouted');
    if (sg.adv) decide(sg.adv, 'reroute');
    offer(null);
  }
  // the advisory (in force) on some of these roads
  const advFor = ids => [...advs.values()].find(a => !a.cleared && a.msg.ids.some(id => ids.includes(id))) || null;
  // The last road of the route where a way round the advisory still starts (the turn the citizen must not miss).
  function lastTurn(a) {
    const d = destOf(trip.dest); if (!d || !trip.route) return -1;
    const key = trip.route.join() + '|' + trip.dest;
    if (a.turn && a.turn.key === key) return a.turn.j;
    const ids = new Set(a.msg.ids), k = trip.route.findIndex((id, n) => n >= trip.i && ids.has(id));
    let j = -1;
    for (let n = k - 1; k > 0 && n >= trip.i; n--) { const r = smart(trip.route[n], d.node); if (r && !r.some(id => ids.has(id))) { j = n; break; } }
    a.turn = { key, j };
    return j;
  }
  function noThanks() { const sg = trip.suggest; if (sg && sg.adv) decide(sg.adv, 'continue'); trip.dismissed = sg ? sg.r.join() : null; offer(null); }
  function decide(a, choice) { a.choice = choice; a.seen = true; HUB.send('receipt', { advId: a.msg.advId, where: a.where, seen: true, choice }); }

  // ------------------------------------------------------------------ advisories
  // An advisory is for the people at that location: on one of its roads now, about to enter one (the rest of the
  // trip uses it), or within ~500 m of them. Anyone else never sees it.
  const NEAR = 500;
  function distToRoads(xy, ids) {
    let best = Infinity;
    for (const id of ids) {
      const L = sim.links[id]; if (!L) continue;
      for (let k = 0; k + 1 < L.pts.length; k++) {
        const [ax, ay] = L.pts[k], [bx, by] = L.pts[k + 1], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
        const u = Math.max(0, Math.min(1, ((xy[0] - ax) * dx + (xy[1] - ay) * dy) / l2));
        best = Math.min(best, Math.hypot(xy[0] - ax - u * dx, xy[1] - ay - u * dy));
      }
    }
    return best;
  }
  // One rule: an advisory is for the citizens within 500 m of its roads (where they are now). Anyone further away
  // does not get it; someone driving towards it gets it when they come within 500 m. a.onRoute: the rest of the
  // route also goes through it (its roads, or a junction of them), so a way round is suggested.
  function evaluate(a, any) {
    if (a.cleared) return null;
    const p = position();
    if (!p || (!any && distToRoads(p.xy, a.msg.ids) > NEAR)) return null;
    const ids = new Set(a.msg.ids);
    const nodes = a.nodes || (a.nodes = new Set(a.msg.ids.flatMap(id => { const L = sim.links[id]; return L ? [L.from, L.to] : []; }).filter(n => n && n[0] !== 'X')));
    const rest = trip.route ? trip.route.slice(trip.i) : [];
    a.onRoute = rest.some(id => ids.has(id));                                    // the route uses the closed roads: suggest a way round
    a.passes = !a.onRoute && rest.some(id => nodes.has(sim.links[id].to));    // it only goes past them
    return ids.has(p.id) ? 'on-road' : 'nearby';
  }
  // The advisory, once, as a notification. On the trip SAARTHI suggests a way round; the citizen decides.
  function push(a) {
    a.notified = true;
    unread++; badge();
    HUB.send('receipt', { advId: a.msg.advId, where: a.where });
    let sg = null;
    if (a.onRoute) { sg = suggestion(); if (sg) sg.adv = a; offer(sg, a); }
    const took = !a.onRoute && trip.taken && a.msg.ids.some(id => trip.taken.ids.includes(id)) ? trip.taken : null;
    if (took && !a.choice) decide(a, 'reroute'); // the route goes through it: suggest a way round (before or during the trip)
    const body = sg
      ? `${firstLine(a)} It is on your route.
➜ Way round: via ${viaOf(sg, a)}, ${etaText(sg.after)} to arrive.${saving(sg, a) ? `
${savedLine(saving(sg, a))}.` : ''}`
      : took
        ? `${firstLine(a)}
✓ You are already on the way round via ${took.via}. Keep following the blue line.${took.sv ? `
${savedLine(took.sv)}.` : ''}`
      : !a.onRoute && (trip.plain || []).some(id => a.msg.ids.includes(id))
        ? `${firstLine(a)}
✓ Your route already goes round it (${etaText()} to arrive).`
      : a.onRoute && trip.on ? `${firstLine(a)} It is on your route and there is no other way on the main roads: expect a delay.`
      : a.onRoute ? `${firstLine(a)}
Your planned route goes round it.`
      : trip.route ? `${firstLine(a)}
✓ Within 500 m of you, but your route does not use this road: no change needed, you lose no time.`
      : `Within 500 m of you. ${firstLine(a)}`;
    SH.notify({
      app: 'SAARTHI · Traffic Control', title: sg ? `${a.msg.title}: take the way round` : a.msg.title, body, kind: 'crit', ms: 15000, tag: a.msg.advId,
      actions: sg ? [{ label: 'Take suggested route', fn: takeSuggestion }, { label: 'Keep my route', fn: noThanks }] : [{ label: a.onRoute && trip.on ? 'OK, keep going' : 'OK', fn: () => seen(a) }],
      onOpen: () => { seen(a); showTab('alerts'); },
    });
    render();
  }
  function seen(a) { if (!a.seen) { a.seen = true; HUB.send('receipt', { advId: a.msg.advId, where: a.where, seen: true, choice: a.choice || undefined }); } }
  function checkAll(quiet) {
    FM.marks = [];
    for (const a of advs.values()) {
      if (a.cleared) continue;
      let w = evaluate(a);
      if (!w && trip.on && !a.notified) { const j = lastTurn(a); if (j >= 0 && trip.i >= j) { w = 'approaching'; evaluate(a, true); } }
      a.hit = !!w; if (w) { a.where = w; a.shown = true; }
      if (a.shown) FM.marks.push({ ids: a.msg.ids, color: 'rgba(208,59,59,0.55)' }); // only advisories meant for me
      if (w && !a.notified && trip.route && trip.on) push(a); // only on the trip, once within 500 m (never on the planning screen)
    }
  }
  HUB.on('advisory', m => {
    if (m.area !== me.area || advs.has(m.advId)) return;
    advs.set(m.advId, { msg: m, notified: false });
    checkAll(false);
    render();
  });
  HUB.on('advisory-clear', m => {
    const a = advs.get(m.advId); if (!a || a.cleared) return;
    a.cleared = true; a.clearText = m.text;
    if (a.notified) SH.notify({ app: 'SAARTHI · Traffic Control', title: 'Road open again', body: m.text, kind: 'ok', ms: 8000 });
    if (!trip.on) plan();
    checkAll(true); render();
  });
  HUB.on('report-update', m => {
    if (m.to !== me.id) return;
    const r = myReports.get(m.reportId); if (r) r.updates.push(m);
    SH.notify({ app: 'SAARTHI · Your report', title: 'Update on your report', body: m.text, kind: 'ok', ms: 10000 });
    unread++; badge(); render();
  });
  HUB.on('reset', () => { advs.clear(); myReports.clear(); FM.marks = []; FM.alt = null; FM.old = null; unread = 0; badge(); if (!trip.on) plan(); render(); });
  // what was sent before this app opened (still open)
  const cleared = new Set(HUB.history('advisory-clear').map(m => m.advId));
  for (const m of HUB.history('advisory')) if (m.area === me.area && Date.now() - m.at < 3 * 3600e3) advs.set(m.advId, { msg: m, notified: false, cleared: cleared.has(m.advId) });
  for (const m of HUB.history('report')) if (m.from === me.id) myReports.set(m.reportId, { msg: m, updates: [] });
  for (const m of HUB.history('report-update')) { const r = myReports.get(m.reportId); if (r) r.updates.push(m); }

  function badge() {
    for (const el of [$('#c-bn'), $('#c-tn')]) { el.hidden = !unread; el.textContent = unread; }
  }

  // ------------------------------------------------------------------ sheets
  const opt = (v, t, s) => `<option value="${esc(v)}"${s ? ' selected' : ''}>${esc(t)}</option>`;
  let report = { kind: 'crash' };
  const KINDS = [['crash', '💥', 'Crash'], ['breakdown', '🚗', 'Breakdown'], ['parking', '🅿️', 'Illegal parking'], ['jam', '🚦', 'Heavy jam'], ['signal', '🔴', 'Signal not working'], ['waterlogging', '🌊', 'Waterlogging'], ['pothole', '🕳️', 'Pothole'], ['other', '❓', 'Other']];
  const groups = () => ['Places', 'Crossings', 'Leaving the area'].map(g => [g, dests.filter(d => d.group === g)]).filter(([, l]) => l.length);

  function render() {
    const el = $('#c-sheet');
    if (tab === 'trip') {
      // the suggestion card (before and during the trip): the time saved first, Take it / No thanks
      const sugCard = () => (trip.suggest ? `<div class="sug">${(() => {
          const sg = trip.suggest, a = sg.adv, sv = saving(sg, a), via = esc(viaOf(sg, a));
          const what = a ? esc(firstLine(a)) + (trip.on ? ' It is on your route ahead.' : ' It is on this route.') : sg.why ? esc(sg.why.text[0].toUpperCase() + sg.why.text.slice(1)) + ' ahead.' : 'A quicker way.';
          return `<div class="save">➜ Way round: via ${via}, ${etaText(sg.after)} to arrive</div>`
            + (sv ? `<div class="muted2"><b>${esc(savedLine(sv))}</b></div>` : '') + `<b>${what}</b>`;
        })()} <span class="muted2">Dashed green on the map.${trip.wait ? ' Waiting at the turn for your choice.' : ''}</span>
        <div class="btnrow"><button class="btn btn-sm btn-primary" id="s-take">Take it</button><button class="btn btn-sm btn-ghost" id="s-no">No thanks</button></div></div>` : '');
      const bindSug = () => { if (trip.suggest) { $('#s-take').addEventListener('click', takeSuggestion); $('#s-no').addEventListener('click', noThanks); } };
      if (!trip.on) {
        el.dataset.key = '';
        const starts = startPlaces();
        el.innerHTML = `<h3>Where to?</h3>
          <label>From<select id="t-o"><option value="here" selected>My location · ${esc(here.id ? roadName(here.id) : '…')}</option>${['Start of a road into the area', 'Crossings', 'Places'].map(g => `<optgroup label="${esc(g)}">${starts.filter(p => p.group === g).map(p => opt(p.key, p.name)).join('')}</optgroup>`).join('')}</select></label>
          <p class="muted2" style="margin:-4px 0 8px">${esc(here.note)} You can also tap the map.</p>
          <label>To<select id="t-d">${groups().map(([g, l]) => `<optgroup label="${esc(g)}">${l.map(d => opt(d.key, d.name, d.key === trip.dest)).join('')}</optgroup>`).join('')}</select></label>
          ${trip.route ? `<p class="nextroad">Via <b>${esc(roadsOf(trip.route).slice(0, 4).join(' → ') || 'local roads')}</b> · ${(len(trip.route) / 1000).toFixed(1)} km · about <b>${etaText()}</b> with live traffic</p>` : '<p class="nextroad">No route on the main roads from here to there.</p>'}
          ${sugCard()}
          ${trip.done ? '<p class="nextroad">✓ You have arrived.</p>' : ''}
          <button class="btn btn-primary" id="t-go"${trip.route ? '' : ' disabled'}>Start trip</button>`;
        $('#t-o').addEventListener('change', e => { const p = starts.find(x => x.key === e.target.value); if (p) startAt(p); render(); });
        $('#t-d').addEventListener('change', e => { trip.dest = e.target.value; plan(); render(); });
        bindSug();
        $('#t-go').addEventListener('click', () => {
          SH.askPermission();
          if (!trip.route || trip.done) plan();
          if (!trip.route) return;
          trip.on = true; trip.done = false; FM.follow = true;
          trip.id = `trip-${Date.now().toString(36)}`; logTrip('started');
          checkAll(false); render();
        });
      } else {
        const p = position(), v = FM.speedOf(p.id) * 3.6;
        const nextNamed = trip.route.slice(trip.i + 1).map(roadName).find(n => n !== 'a side road' && n !== roadName(p.id));
        const ca = closedAhead();
        const live = `<div><b>${etaText()}</b><span>to arrive</span></div><div><b>${((len(trip.route.slice(trip.i)) - trip.s) / 1000).toFixed(1)} km</b><span>left</span></div><div><b>${Math.round(v)}</b><span>km/h here</span></div>`;
        const where = `On <b>${esc(roadName(p.id))}</b>${nextNamed ? ` · next <b>${esc(nextNamed)}</b>` : ''} · to <b>${esc((destOf(trip.dest) || {}).name || '')}</b>`;
        // only the numbers change every second: the buttons stay put, so a click is never lost to a redraw
        const key = [trip.suggest ? trip.suggest.r.join() : '', trip.wait, !!FM.old, !!trip.taken, !!ca, trip.mul].join('|');
        if (el.dataset.key === key && el.querySelector('.trip-live')) {
          el.querySelector('.trip-live').innerHTML = live; el.querySelector('.nextroad').innerHTML = where;
          return;
        }
        el.dataset.key = key;
        el.innerHTML = `<div class="trip-live">${live}</div>
          <p class="nextroad">${where}</p>
          ${sugCard()}
          ${trip.taken ? `<p class="avoid">✓ You took the suggested route${trip.taken && trip.taken.sv ? (trip.taken.sv.secs ? `: saves about <b>${dur(trip.taken.sv.secs)}</b>` : `: ${esc(trip.taken.sv.text)}`) : ''}${FM.old ? ' (old way in red)' : ''}</p>` : ''}
          ${ca ? '<p class="nextroad" style="color:var(--bad-text)"><b>Road closed ahead.</b> Police barricade: finding a way round…</p>' : ''}
          <div class="btnrow"><div class="seg speed" title="Demo: how fast the car moves"><button data-m="1" class="${trip.mul === 1 ? 'on' : ''}">1×</button><button data-m="5" class="${trip.mul === 5 ? 'on' : ''}">5×</button><button data-m="10" class="${trip.mul === 10 ? 'on' : ''}">10×</button></div><button class="btn btn-sm btn-ghost" id="t-end">End trip</button></div>`;
        document.querySelectorAll('.speed button').forEach(b => b.addEventListener('click', () => { trip.mul = +b.dataset.m; render(); }));
        bindSug();
        $('#t-end').addEventListener('click', () => { logTrip('ended early'); stopAt(position()); });
      }
    } else if (tab === 'alerts') {
      unread = 0; badge();
      const list = [...advs.values()].filter(a => a.shown).sort((x, y) => y.msg.at - x.msg.at); // only those meant for me
      const reps = [...myReports.values()].sort((x, y) => y.msg.at - x.msg.at);
      el.innerHTML = `<h3>Alerts for where you are</h3><ul class="feed">${list.length ? list.map(a => `<li class="${a.cleared ? 'done' : a.hit ? 'mine' : ''}" data-adv="${esc(a.msg.advId)}">
          <div class="h"><span>Traffic Control · ${esc(a.msg.name || 'control room')}</span><span>${SH.hhmm(a.msg.at)}</span></div>
          <b>${esc(a.msg.title)}</b><p>${esc(a.cleared ? a.clearText || 'Open again.' : a.msg.body)}</p>
          ${a.cleared ? '<span class="tag" style="background:var(--status-good)">Cleared</span>' : a.hit ? `<span class="tag">${a.onRoute ? 'Near you, on your route' : 'Near you'}${a.choice ? ` · ${a.choice === 'reroute' ? 'you took the suggested route' : 'you kept your route'}` : ''}</span>` : ''}</li>`).join('')
        : '<li class="empty">No traffic advisories for your route or where you are. You get one if the control room sends it for roads on your trip or within 500 m of you.</li>'}</ul>
        ${reps.length ? `<h3 style="margin-top:14px">Your reports</h3><ul class="feed">${reps.map(r => `<li><div class="h"><span>${esc(r.msg.where)}</span><span>${SH.hhmm(r.msg.at)}</span></div><b>${esc((KINDS.find(k => k[0] === r.msg.kind) || [])[2] || r.msg.kind)}</b>
          <p>${esc(r.updates.length ? r.updates[r.updates.length - 1].text : 'Sent to the control room. Waiting for them to look at it.')}</p></li>`).join('')}</ul>` : ''}`;
      for (const a of list) if (a.hit) seen(a);
    } else {
      const p = position();
      el.innerHTML = `<h3>Report a problem</h3>
        <div class="kinds">${KINDS.map(([k, ic, t]) => `<button data-k="${k}" class="${report.kind === k ? 'on' : ''}"><span>${ic}</span>${t}</button>`).join('')}</div>
        <label>Where<input value="${esc(p ? roadName(p.id) : '')}" disabled></label>
        <label>Details (optional)<input id="r-note" maxlength="120" placeholder="e.g. two cars, left lane blocked"></label>
        <button class="btn btn-primary" id="r-send"${p ? '' : ' disabled'}>Send to traffic control</button>
        <p class="muted2" style="margin-top:8px">Your location is sent with the report. The control room sees it on its map.</p>`;
      el.querySelectorAll('button[data-k]').forEach(b => b.addEventListener('click', () => { report.kind = b.dataset.k; render(); }));
      $('#r-send').addEventListener('click', () => {
        const pos = position(), note = $('#r-note').value.trim();
        const m = HUB.send('report', { reportId: `rep-${Date.now().toString(36)}`, kind: report.kind, where: roadName(pos.id), link: pos.id, x: pos.xy[0], y: pos.xy[1], note });
        myReports.set(m.reportId, { msg: m, updates: [] });
        SH.notify({ app: 'SAARTHI', title: 'Report sent', body: 'The control room has it on its map. You will get an update here.', kind: 'ok', ms: 6000 });
        showTab('alerts');
      });
    }
  }
  function showTab(t) {
    tab = t;
    document.querySelectorAll('#c-tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
    render();
  }
  $('#c-tabs').addEventListener('click', e => { const b = e.target.closest('button[data-t]'); if (b) showTab(b.dataset.t); });
  $('#c-bell').addEventListener('click', () => showTab('alerts'));
  $('#z-in').addEventListener('click', () => { FM.follow = false; FM.zoom(1.4); });
  $('#z-out').addEventListener('click', () => { FM.follow = false; FM.zoom(1 / 1.4); });
  $('#z-me').addEventListener('click', () => { FM.follow = true; });

  // the trip is over (arrived or ended): you are now where it stopped, and the next trip starts from there
  function stopAt(p) {
    trip.on = false; FM.old = null; trip.suggest = null; FM.alt = null;
    const L = p && sim.links[p.id], d = destOf(trip.dest);
    // ended at the edge of the map (a road leading off it): nothing starts from there, so back to the demo start
    const offMap = !L || L.to[0] === 'X' || !(d && sim.shortest(L.id, d.node, ff));
    if (offMap) { demoHere('Your last trip ended at the edge of the map, so you are back at the demo location. Tap the map to move.'); render(); return; }
    here.id = p.id; here.s = Math.min(trip.s, L.length - 2); here.src = 'trip'; here.note = 'Where your last trip ended';
    plan(); render();
  }

  // ------------------------------------------------------------------ moving, presence
  let lastT = performance.now(), lastPres = 0, lastSheet = 0, lastRaf = 0;
  function frame(now, bg) {
    if (!bg) lastRaf = now;
    const dt = Math.min(bg ? 2 : 0.5, (now - lastT) / 1000); lastT = now;
    if (trip.on && trip.route) {
      // demo driving: the live speed of the road, but never below a slow crawl (6 m/s), times the demo speed
      if (!trip.wait) trip.s += Math.max(FM.speedOf(trip.route[trip.i]), 6) * trip.mul * dt; // waiting at the turn for the citizen's choice
      for (let n = 0; n < 30 && trip.on && trip.route; n++) { // on to the next roads, keeping the distance left over (no lost ground at 10×)
        const id = trip.route[trip.i], L = sim.links[id];
        if (trip.s < L.length) break;
        if (closedAhead()) { trip.s = L.length - 1; if (!trip.suggest) offer(suggestion()); break; } // the barricade: wait, with a way round suggested
        if (trip.i + 1 < trip.route.length) {
          const over = trip.s - L.length;
          trip.i++; trip.s = 0; FM.routeFrom = trip.i; checkAll(false);
          if (trip.suggest && trip.route.indexOf(trip.suggest.from, trip.i) < 0) { // moved on: the suggestion again, from here
            const adv = trip.suggest.adv; offer(suggestion(), adv);
          }
          if (trip.wait) break; // an alert popped: stop here for the citizen's choice
          trip.s = over;
        } else { logTrip('arrived'); SH.notify({ app: 'SAARTHI', title: 'You have arrived', body: (destOf(trip.dest) || {}).name || '', kind: 'ok', ms: 5000 }); trip.done = true; stopAt({ id, xy: null }); break; }
      }
    }
    // the 500 m check on every frame while driving, so it pops right at the 500 m line at any speed
    if (trip.on && [...advs.values()].some(a => !a.cleared && !a.notified)) checkAll(false);
    const p = position();
    FM.me = p ? p.xy : null;
    FM.routeS = trip.on ? trip.s : (trip.route ? trip.s : 0);
    if (!bg) FM.draw(now);
    if (now - lastPres > 3000 && p) {
      lastPres = now;
      checkAll(false); // moved within 500 m of an advisory's roads?
      if (false) { // (off) quiet jam suggestions: a way round now only comes with an advisory's alert, within 500 m
        const bad = problems(), hit = trip.route.slice(trip.i + 1).find(id => bad.has(id) && bad.get(id).why !== 'advisory' && !advFor([id]) && distToRoads(p.xy, [id]) <= NEAR); // within 500 m only
        const sg = hit && suggestion();
        if (sg && sg.r.join() !== trip.dismissed) { frame.jamAt = Date.now(); offer(sg); }
      }
      HUB.send('presence', { x: p.xy[0], y: p.xy[1], link: p.id, detail: trip.on ? `driving to ${(destOf(trip.dest) || {}).name || ''}` : 'planning a trip', moving: trip.on });
    }
    if (trip.on && tab === 'trip' && now - lastSheet > 1000) { lastSheet = now; render(); }
    if (!bg) requestAnimationFrame(frame);
  }
  // keeps moving (and telling the control room where it is) while the tab is behind another window
  setInterval(() => { if (performance.now() - lastRaf > 1500) frame(performance.now(), true); }, 1000);
  window.addEventListener('beforeunload', () => HUB.send('bye', {}));

  window.SAARTHI_CITIZEN = { trip, advs, FM, here, plan, dests, suggestion, smart, problems }; // for checking from the console
  // a destination across the area from the demo location, so a first trip crosses it
  demoHere('Demo location. Tap the map to move it.');
  const start = FM.point(here.id, here.s);
  // the demo trip: on Film City it runs through Lt. Vijyant Thapar Marg × Tulsi Marg (a known closure site with a way round)
  const DEMO_DEST = { fco: 'x:X11' }[me.area];
  trip.dest = destOf(DEMO_DEST) ? DEMO_DEST : (dests.filter(d => d.group !== 'Leaving the area').concat(dests).filter(d => { const r = sim.shortest(here.id, d.node, ff); return r && r.length > 6; })
    .sort((a, b) => Math.hypot(b.xy[0] - start[0], b.xy[1] - start[1]) - Math.hypot(a.xy[0] - start[0], a.xy[1] - start[1]))[0] || dests[0]).key;
  plan();
  render();
  // Demo: the phone's live location is not used; the citizen starts at the demo location (tap the map to move).
  // For a real deployment call locate() here (GPS, with the user's permission).
  requestAnimationFrame(frame);
})();
