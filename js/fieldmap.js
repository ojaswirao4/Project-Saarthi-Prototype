/* The map in the citizen and police apps: the same real roads as the control room, coloured by the live
 * traffic the control room sends (green / amber / red by speed), closed roads, roads under an advisory, the
 * user's own route and position. It builds the area's road network locally (no vehicles: the traffic itself
 * runs in the control room) so positions match the controller's map exactly. */
(function () {
  'use strict';
  const S = window.SAARTHI, HUB = window.SAARTHI_HUB;

  function readTheme() {
    const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim();
    return {
      ground: v('--map-ground'), block: v('--map-block'), blockText: v('--map-block-text'), road: v('--map-road'),
      median: v('--map-median'), lane: v('--map-lane'), kerb: v('--map-kerb'), parked: v('--map-parked'),
      label: v('--map-label'), label2: v('--map-label-2'), accent: v('--accent'),
      green: v('--status-good'), amber: v('--status-warn'), red: v('--status-crit'),
      types: { car: v('--t-car'), tw: v('--t-tw'), auto: v('--t-auto'), erick: v('--t-erick'), bus: v('--t-bus'), truck: v('--t-truck') },
      surface: v('--surface'), ink2: v('--ink-2'), muted: v('--muted'), grid: v('--grid'), axis: v('--axis'),
      fixed: v('--series-fixed'), smart: v('--series-smart'), vip: v('--vip'),
    };
  }

  class FieldMap {
    constructor(canvas, area) {
      this.area = area;
      this.canvas = canvas;
      this.sim = new S.Sim({ mode: 'adaptive', seed: 1, startHour: 8, network: area }); // roads only: never stepped
      this.R = new window.Renderer(canvas);
      this.R.sim = this.sim; this.R.selected = null;
      this.R.theme = readTheme();
      document.addEventListener('themechange', () => { this.R.theme = readTheme(); });
      this.route = null;      // link ids of the user's route
      this.routeFrom = 0;     // index of the link the user is on
      this.alt = null;        // a way round, shown dashed
      this.old = null;        // the route given up to avoid a problem: red dashed, for a while
      this.onTap = null;      // (x, y) => a tap on the map (not a drag)
      this.marks = [];        // advisory roads: { ids, color }
      this.me = null;         // [x, y]
      this.target = null;     // [x, y] a destination pin (police task)
      this.follow = true;
      this.extra = null;      // (ctx, R) => draws more
      new ResizeObserver(() => this.R.resize()).observe(canvas.parentElement);
      // map style: street map / satellite / plain roads (the same choice as the control room's map)
      const BM = window.SAARTHI_BASEMAP;
      if (BM && this.sim.net.center && !this.sim.net.schematic) {
        // one small button with the map buttons: each tap switches Map → Satellite → Plain
        const box = document.createElement('button');
        box.className = 'mapstyle';
        const names = { streets: 'Map', satellite: 'Sat', off: 'Plain' }, full = { streets: 'Street map', satellite: 'Satellite', off: 'Plain roads' };
        const mark = () => { box.textContent = names[BM.mode]; box.title = `Background: ${full[BM.mode]} (tap to change)`; box.setAttribute('aria-label', box.title); };
        box.addEventListener('click', () => { BM.mode = BM.MODES[(BM.MODES.indexOf(BM.mode) + 1) % BM.MODES.length]; mark(); });
        document.addEventListener('basemapchange', mark);
        window.addEventListener('storage', e => { if (e.key === 'saarthi-basemap' && BM.MODES.includes(e.newValue)) BM.mode = e.newValue; });
        mark();
        const col = canvas.parentElement.querySelector('.mapbtns');
        (col || canvas.parentElement).appendChild(box);
      }
      let down = null;
      canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, moved: false }; canvas.setPointerCapture(e.pointerId); });
      canvas.addEventListener('pointermove', e => {
        if (!down) return;
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) { this.follow = false; this.R.pan(dx, dy); down = { x: e.clientX, y: e.clientY, moved: true }; }
      });
      canvas.addEventListener('pointerup', e => {
        if (down && !down.moved && this.onTap) { const [x, y] = this.R.toWorld(e.clientX, e.clientY); this.onTap(x, y); }
        down = null;
      });
      window.SAARTHI_MAPKEYS(canvas, this.R, () => { this.follow = false; }); // arrow keys move the map, + / − zoom
      canvas.addEventListener('wheel', e => { e.preventDefault(); this.follow = false; this.R.zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.2 : 1 / 1.2); }, { passive: false });
    }
    zoom(f) { const r = this.canvas.getBoundingClientRect(); this.R.zoomAt(r.left + r.width / 2, r.top + r.height / 2, f); }
    centre(x, y, z) { const v = this.R.view; v.z = Math.max(v.z, z || 4); v.cx = x; v.cy = y; this.R.layout(); }
    // live traffic from the control room: link id -> % of free speed
    traffic() { return HUB.traffic.get(this.area) || null; }
    speedOf(id) {
      const L = this.sim.links[id], t = this.traffic();
      if (!L) return 10;
      if (t && t.closed && t.closed.includes(id)) return 0;
      const hit = t && t.sp.find(x => x[0] === id);
      return Math.max(1.5, L.vmax * (hit ? hit[1] / 100 : 0.9));
    }
    point(id, s) { const L = this.sim.links[id]; const t = this.tail(L, Math.max(0, Math.min(L.length, s))); return t ? t[0].slice() : S.lanePoint(L, L.lanes >> 1, s); }

    // one continuous line along consecutive roads (no gaps at the junctions between them); first: points to start with
    line(ids, color, w, dash, first) {
      const ctx = this.R.ctx, s = this.R.scale, pts = first ? first.slice() : [];
      for (const id of ids) { const L = this.sim.links[id]; if (L) pts.push(...L.pts); }
      if (pts.length < 2) return;
      ctx.strokeStyle = color; ctx.lineWidth = w / s; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash(dash ? dash.map(d => d / s) : []);
      ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      ctx.setLineDash([]);
    }
    stroke(ids, color, w, dash) {
      const ctx = this.R.ctx, s = this.R.scale;
      ctx.strokeStyle = color; ctx.lineWidth = w / s; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash(dash ? dash.map(d => d / s) : []);
      for (const id of ids) {
        const L = this.sim.links[id]; if (!L) continue;
        ctx.beginPath(); L.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    draw(now) {
      const R = this.R;
      if (!R.scale) { R.resize(); if (!R.scale) return; }
      if (this.me) {
        const d = this.shown ? Math.hypot(this.me[0] - this.shown[0], this.me[1] - this.shown[1]) : Infinity;
        if (d > 250) this.shown = this.me.slice(); // a real jump (a new trip, a tap): no gliding
        else { const k = 0.18; this.shown = [this.shown[0] + (this.me[0] - this.shown[0]) * k, this.shown[1] + (this.me[1] - this.shown[1]) * k]; }
      } else this.shown = null;
      if (this.follow && this.shown) { const v = R.view; v.z = Math.max(v.z, 4.5); v.cx = this.shown[0]; v.cy = this.shown[1]; }
      R.draw(now);
      R.world();
      const th = R.theme, t = this.traffic();
      if (t) { // traffic colours like a navigation app: every road green, amber where slow, red where jammed
        const slow = new Map(t.sp), green = [], amber = [], red = [];
        for (const L of this.sim.linkList) { const p = slow.has(L.id) ? slow.get(L.id) : 100; (p < 35 ? red : p < 65 ? amber : green).push(L.id); }
        this.stroke(green, '#1aa260', 3);
        this.stroke(amber, '#f59e0b', 3.5);
        this.stroke(red, '#dc2626', 4);
        if (t.closed && t.closed.length) { this.stroke(t.closed, '#000', 6); this.stroke(t.closed, th.red, 4, [6, 5]); }
      }
      for (const m of this.marks) this.stroke(m.ids, m.color, 9, null), this.stroke(m.ids, '#fff', 1.5, [4, 6]);
      if (this.old) { this.line(this.old, '#fff', 7); this.line(this.old, '#dc2626', 4, [5, 6]); }
      if (this.alt) { this.line(this.alt, '#fff', 8); this.line(this.alt, '#0f9f7a', 5, [10, 6]); }
      if (this.route) {
        // the route ahead only: the road the user is on is drawn from where they are, not from its start
        const rest = this.route.slice(this.routeFrom + 1), cur = this.route[this.routeFrom];
        const part = cur ? this.tail(this.sim.links[cur], this.routeS || 0) : null;
        for (const [c, w] of [['#fff', 9], ['#2a78d6', 5.5]]) this.line(rest, c, w, null, part || []);
        const Ln = this.sim.links[this.route[this.route.length - 1]];
        if (Ln) { const [x, y] = S.lanePoint(Ln, 0, Ln.length); this.pin(x, y, '#0b1220'); }
      }
      if (this.target) this.pin(this.target[0], this.target[1], '#d03b3b');
      if (this.extra) this.extra(R.ctx, R);
      if (this.me) {
        const ctx = R.ctx, s = R.scale, [x, y] = this.shown || this.me, pulse = 1 + 0.25 * Math.sin(now / 300);
        ctx.fillStyle = 'rgba(42,120,214,0.18)'; ctx.beginPath(); ctx.arc(x, y, 18 * pulse / s, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = this.meColor || '#2a78d6'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 / s;
        ctx.beginPath(); ctx.arc(x, y, 8 / s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    // the part of a road's line from distance s (metres along it) to its end
    tail(L, s) {
      if (!L) return null;
      const segs = []; let total = 0;
      for (let k = 0; k + 1 < L.pts.length; k++) { const d = Math.hypot(L.pts[k + 1][0] - L.pts[k][0], L.pts[k + 1][1] - L.pts[k][1]); segs.push(d); total += d; }
      let want = Math.max(0, Math.min(1, s / (L.length || 1))) * total, k = 0;
      while (k < segs.length && want > segs[k]) { want -= segs[k]; k++; }
      if (k >= segs.length) return [L.pts[L.pts.length - 1]];
      const u = segs[k] ? want / segs[k] : 0, [ax, ay] = L.pts[k], [bx, by] = L.pts[k + 1];
      return [[ax + (bx - ax) * u, ay + (by - ay) * u]].concat(L.pts.slice(k + 1));
    }
    pin(x, y, color) {
      const ctx = this.R.ctx, s = this.R.scale, k = 1 / s;
      ctx.fillStyle = color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * k;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(x - 9 * k, y - 12 * k, x - 9 * k, y - 24 * k, x, y - 24 * k);
      ctx.bezierCurveTo(x + 9 * k, y - 24 * k, x + 9 * k, y - 12 * k, x, y); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y - 17 * k, 3.2 * k, 0, Math.PI * 2); ctx.fill();
    }
  }

  // Map edges a trip can start or end at (named by the road they are on), and junction names.
  function placeName(sim, node) {
    if (node.name && !/^X/.test(node.name)) return node.name;
    const L = node.entry || (node.exit) || null;
    return (L && L.name) || node.id;
  }

  window.SAARTHI_FIELDMAP = { FieldMap, placeName, readTheme };
})();
