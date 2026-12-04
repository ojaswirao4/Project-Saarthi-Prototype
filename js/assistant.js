/* SAARTHI Assistant: give instructions by voice (or by typing) instead of clicking through the forms.
 * One assistant for all three apps; each app's commands are below (controller, police, citizen).
 * Speech: the browser's own speech recognition (Chrome / Edge), English (India) or Hindi; replies are spoken
 * too unless sound is muted. Nothing that changes the roads or reaches the public happens without a "yes":
 * the assistant fills the form, shows it, and asks first. */
(function () {
  'use strict';
  const HUB = window.SAARTHI_HUB, SH = window.SAARTHI_SHELL;
  const me = HUB && HUB.session();
  if (!me) return;
  const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const esc = SH.esc;

  // ------------------------------------------------------------------ text: Hindi to Latin, fuzzy road names
  const CONS = { 'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'f', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h', 'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'फ़': 'f', 'ड़': 'r', 'ढ़': 'rh' };
  const VOW = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऋ': 'ri' };
  const MAT = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ृ': 'ri' };
  function translit(s) {
    s = s.normalize('NFC').replace(/[०-९]/g, d => String('०१२३४५६७८९'.indexOf(d)));
    let out = '';
    const ch = [...s];
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i], nx = ch[i + 1];
      if (CONS[c] != null) {
        const two = nx === '़' && CONS[c + nx] != null ? CONS[c + nx] : CONS[c];
        if (nx === '़') i++;
        const n2 = ch[i + 1];
        out += two + (MAT[n2] != null || n2 === '्' ? '' : (n2 && /[ऀ-ॿ]/.test(n2) && n2 !== 'ं' && n2 !== 'ँ' ? 'a' : n2 === 'ं' || n2 === 'ँ' ? 'a' : ''));
      } else if (VOW[c] != null) out += VOW[c];
      else if (MAT[c] != null) out += MAT[c];
      else if (c === 'ं' || c === 'ँ') out += 'n';
      else if (c === 'ः') out += 'h';
      else if (c === '्' || c === '़') out += '';
      else if (c === '।') out += ' ';
      else out += c;
    }
    return out;
  }
  // number words → digits, and a plain lower-case Latin form of what was said
  const NUM = { one: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, tin: 3, four: 4, chaar: 4, char: 4, five: 5, paanch: 5, panch: 5, ten: 10, das: 10, fifteen: 15, pandrah: 15, twenty: 20, bees: 20, thirty: 30, tees: 30, fourty: 40, forty: 40, fortyfive: 45, sixty: 60, saath: 60, ninety: 90, nabbe: 90 };
  const skel = w => w.replace(/y$/, 'i').replace(/ph/g, 'f').replace(/w/g, 'v').replace(/[aeiouh]/g, '').replace(/(.)\1+/g, '$1');
  // English words said in Hindi come back in Devanagari ("एडवाइजरी"): map them back by their consonants
  const LOAN = { dvjr: 'advisory', dvzr: 'advisory', mbln: 'ambulance', mblns: 'ambulance', klj: 'close', klz: 'close', rprt: 'report', strt: 'start', trp: 'trip', ksdnt: 'accident', krs: 'crash', krsh: 'crash', sgnl: 'signal', grn: 'green', pls: 'police', fsr: 'officer', ffsr: 'officer', drft: 'draft', snd: 'send', stlt: 'satellite', sttlt: 'satellite', vtrlgng: 'waterlogging', prkng: 'parking', hsptl: 'hospital', tsk: 'task', lrt: 'alert', lrts: 'alerts', mp: 'map', rd: 'road', rod: 'road', rt: 'route', tvrds: 'towards', nr: 'near', lft: 'lift', ys: 'yes', hstr: 'history' };
  function norm(s) {
    const dev = /[ऀ-ॿ]/.test(String(s));
    let t = translit(String(s)).toLowerCase().replace(/[’'`]/g, '').replace(/[^a-z0-9×\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (dev) t = t.split(' ').map(w => LOAN[skel(w)] || w.replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u')).join(' '); // paanee → pani, naheen → nahin
    return t;
  }
  const ALIAS = w => { const k = skel(w); return /^(lt|ltnt|lftnt|lfnt|lnt|lftn)$/.test(k) ? 'lt' : /^(vjndr|vjnt|vjy|bjndr|vjynth|vjnth|vjnd)$/.test(k) ? 'vjynt' : /^(prmr|tppr|tpr|thpr|tbr|pr)$/.test(k) ? 'tpr' : k; }; // names the browser often mishears
  const GENERIC = new Set(['mrg', 'rd', 'rod', 'th', 'f', 'nd', 'twrds', 'tvrds', 'tvrd', 'n', 's', '', 'ne', 'nw', 'se', 'sv', 'e', 'stn', 'mtr', 'ln', 'ctr', 'dg', 't', 'nr', 'b', 'frm', 'tv', 'g', 'dg']);
  const tokens = s => norm(s).split(' ').filter(Boolean).map(ALIAS);
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 9;
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  // by sound: letters the speech model mixes up count as one (g/j/k/s, d/t, p/b/f/v, m/n), so "Vigiant" is
  // "Vijyant", "Grayson" is "Agrasen", "Dodgery" is "Dadri"
  const CMDW = new Set('close closed closing band karo kar do crash accident send bhejo bhej take me to go near at by the a an on in of for from hour hours minute minutes min one two three half because due please report advisory show draft all lanes lane yes no ok okay is it this that there here and then with water logging waterlogging protest jam ke ki ka se par pe liye ghante ghanta minat'.split(' '));
  const PH = w => w.replace(/[bpfv]/g, 'b').replace(/[cgjkqsxz]/g, 'k').replace(/[dt]/g, 'd').replace(/[mn]/g, 'm').replace(/[yw]/g, '').replace(/(.)\1+/g, '$1');
  const same = (a, b) => a === b || (a.length >= 3 && b.length >= 3 && lev(a, b) <= (a.length >= 5 ? 1 : 0)) || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)))
    || (a.length >= 3 && b.length >= 3 && (() => { const p = PH(a), q = PH(b); return p === q || (p.length >= 5 && q.length >= 5 && lev(p, q) <= 1); })()); // one sound off only in longer words: "Kidzania" is not "Agrasen"
  // how well a name (a road, a place) is named in what was said: share of its own words said, in order
  function score(said, name) {
    const ws = norm(said).split(' ').filter(w => w && !CMDW.has(w)), nt = tokens(name).filter(t => !GENERIC.has(t));
    // a common word ("marg", "road", "near") never stands in for a name's own word: "Tulsi Marg" is not "Maharaja"
    const gen = ws.map(w => GENERIC.has(ALIAS(w))), st = ws.map((w, i) => (gen[i] ? '\u0000' : ALIAS(w)));
    const pr = ws.slice(0, -1).map((w, i) => (gen[i] || gen[i + 1] ? '\u0000' : ALIAS(w + ws[i + 1]))); // a name heard as two words: "agra sen", "maha raja"
    if (!nt.length) return { s: 0 };
    let hit = 0, order = 0, last = -1, first = -1;
    const used = new Set(); // each word heard counts for one word of the name
    for (const t of nt) {
      let k = st.findIndex((x, i) => !used.has(i) && same(x, t) && i > last - 3), two = false;
      if (k < 0) { k = pr.findIndex((x, i) => !used.has(i) && !used.has(i + 1) && same(x, t) && i > last - 3); two = k >= 0; }
      if (k >= 0) { hit++; used.add(k); if (two) used.add(k + 1); if (k > last) order++; if (first < 0) first = k; last = k; }
    }
    return { s: hit / nt.length + order * 0.01, hit, first };
  }
  function best(said, items, name = x => x.name, min = 0.5) {
    let top = null;
    for (const it of items) {
      let r = score(said, name(it));
      for (const a of it.alt || []) { const q = score(said, a); if (q.s > r.s) r = q; } // its other names: Hindi, short forms
      if (r.s >= min && (!top || r.s > top.r.s + 1e-9 || (Math.abs(r.s - top.r.s) < 1e-9 && r.hit > top.r.hit))) top = { it, r };
    }
    return top ? top.it : null;
  }
  // "for 2 hours", "aadha ghanta", "90 minutes" → minutes
  function minutesIn(t) {
    t = t.replace(/\b(one|ek|two|do|three|teen|tin|four|chaar|char|five|paanch|panch|ten|das|fifteen|pandrah|twenty|bees|thirty|tees|forty|fourty|sixty|saath|ninety|nabbe)\b/g, w => NUM[w]);
    if (/\b(half an hour|aadha ghant|adha ghant|aadhe ghant|half hour)/.test(t)) return 30;
    if (/\b(dedh|derh) ghant/.test(t)) return 90;
    if (/\b(dhai|dhaai) ghant/.test(t)) return 150;
    let m = t.match(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|ghante|ghanta|ghanton|ghante)/);
    if (m) return Math.round(+m[1] * 60);
    m = t.match(/(\d+)\s*(minutes?|mins?|min|minat|minute)/);
    if (m) return +m[1];
    if (/\b(an|one|1) hour\b|\bghante (ke )?liye|\bek ghant/.test(t)) return 60;
    return null;
  }
  // the time said, exactly: a time the list does not have (45 min) is added to it; outside 5 min-10 h, the nearest
  const closest = (sel, v) => {
    if (v >= 5 && v <= 600 && ![...sel.options].some(o => +o.value === v)) {
      const add = document.createElement('option'); add.value = String(v); add.textContent = `${v} min`;
      const next = [...sel.options].find(o => +o.value > v); sel.insertBefore(add, next || null);
    }
    const o = [...sel.options].reduce((a, b) => (Math.abs(+b.value - v) < Math.abs(+a.value - v) ? b : a)); sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); return +o.value;
  };
  const setSel = (sel, value) => { sel.value = value; sel.dispatchEvent(new Event('change', { bubbles: true })); };
  const clickText = (sel, re) => { const b = $$(sel).find(x => re.test(x.textContent.trim()) && !x.disabled && x.offsetParent !== null); if (b) b.click(); return b; };
  const YES = /^(yes|yeah|yep|ya|ok|okay|okey|sure|confirm|confirmed|do it|go ahead|proceed|haan|han|ha|haa|ji|ji haan|theek hai|thik hai|bilkul|kar do|karo|send it|bhej do|bhejo)\b/;
  const NO = /^(no|nope|cancel|stop|dont|do not|nahi|nahin|na|mat|ruko|rehne do|rahne do)\b/;
  const RHI = { Waterlogging: 'जलभराव', Protest: 'धरना', Procession: 'जुलूस', 'Road works': 'सड़क का काम', 'VIP movement': 'वीआईपी मूवमेंट', Other: 'अन्य' };
  const REASONS = [['Waterlogging', /water|paani|pani|flood|jal|baarish|barish|rain/], ['Protest', /protest|dharna|andolan|strike|hadtal|hartal/], ['Procession', /procession|juloos|julus|rally|yatra|shobha/], ['Road works', /road ?works?|repair|construction|digging|kaam|marammat|khudai/], ['VIP movement', /vip|minister|convoy|mantri/]];

  // ------------------------------------------------------------------ the panel
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let lang = 'en-IN';
  try { lang = localStorage.getItem('saarthi-assist-lang') || 'en-IN'; } catch (e) { /* storage blocked */ }
  let rec = null, listening = false, pending = null;
  const panel = document.createElement('div');
  panel.className = 'assist'; panel.hidden = true;
  panel.innerHTML = `<div class="assist-h"><b>SAARTHI Assistant</b>
      <div class="seg assist-lang" role="group" aria-label="Language"><button data-l="en-IN">EN</button><button data-l="hi-IN">हिंदी</button></div>
      <button class="push-x" data-close aria-label="Close">×</button></div>
    <div class="assist-log" aria-live="polite"></div>
    <div class="assist-in">
      <button class="assist-mic" title="Speak a command" aria-label="Speak a command"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
      <input placeholder="Speak, or type a command…" aria-label="Command">
    </div>
    <div class="assist-status" hidden></div>
    <div class="assist-level" hidden><span class="assist-micname">Microphone…</span><b><i></i></b></div>
    <div class="assist-ex"></div>`;
  const log = panel.querySelector('.assist-log'), input = panel.querySelector('input'), micBtn = panel.querySelector('.assist-mic');
  function line(who, text, cls) {
    const p = document.createElement('p'); p.className = `al ${who} ${cls || ''}`; p.textContent = text;
    log.appendChild(p); while (log.children.length > 30) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
    return p;
  }
  const muted = () => { try { return localStorage.getItem('saarthi-mute') === '1'; } catch (e) { return false; } };
  function say(text, cls) { line('bot', text, cls); remember('bot', text); return speakOnly(text); }
  // ------------------------------------------------------------------ memory
  // Kept in this browser (localStorage, per role), so it lasts across reloads: the conversation, the last road talked
  // about ("close it", "usko kholo"), the last incident, what was done, and names taught ("Agra road means …").
  const MEM_KEY = `saarthi-assist-mem-${me.role}`;
  const blankMem = () => ({ chat: [], road: null, inc: null, done: [], learned: {}, events: [] }); // events: the last incidents, however logged
  const mem = (() => { try { return Object.assign(blankMem(), JSON.parse(localStorage.getItem(MEM_KEY) || '{}')); } catch (e) { return blankMem(); } })();
  function saveMem() { mem.chat = mem.chat.slice(-40); mem.done = mem.done.slice(-30); try { localStorage.setItem(MEM_KEY, JSON.stringify(mem)); } catch (e) { /* storage blocked */ } }
  const areaNow = () => (window.SAARTHI_CONSOLE && window.SAARTHI_CONSOLE.area) || me.area;
  if (HUB) HUB.on('reset', () => { const learned = mem.learned; Object.assign(mem, blankMem(), { learned }); saveMem(); log.innerHTML = ''; });
  function remember(who, text) { if (text) { mem.chat.push({ who, text: String(text), t: Date.now() }); saveMem(); } }
  const hhmm = t => new Date(t).toTimeString().slice(0, 5);
  // ------------------------------------------------------------------ cloud voice (optional, keys in keys.env on the server)
  // ElevenLabs reads aloud in the citizen app (a driver listens instead of looking); Deepgram turns everyone's
  // speech into text (controller, citizen, police); only the citizen app talks back. Without keys, or offline, the browser's voice and the offline speech model are used.
  const cloud = { tts: false, stt: false };
  fetch('api/voice', { cache: 'no-store' }).then(r => (r.ok ? r.json() : {})).then(v => { cloud.tts = !!v.tts; cloud.stt = !!v.stt; }).catch(() => {});
  const cloudTTS = () => me.role === 'citizen' && cloud.tts;
  const cloudSTT = () => cloud.stt; // Deepgram hears everyone: controller, citizen and police
  const forSpeech = t => String(t).replace(/[➜✓]/g, '').replace(/[→·]/g, ',').replace(/\s*×\s*/g, ' and ').replace(/\s+/g, ' ').trim();
  let voiceAudio = null;
  const ttsCache = new Map();
  function stopVoice() {
    try { speechSynthesis.cancel(); } catch (e) { /* no voice */ }
    if (voiceAudio) { try { voiceAudio.pause(); } catch (e) { /* stopped */ } voiceAudio = null; }
  }
  async function elevenSpeak(text) {
    let url = ttsCache.get(text);
    if (!url) {
      const r = await fetch('api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      url = URL.createObjectURL(await r.blob());
      ttsCache.set(text, url);
    }
    stopVoice();
    const a = voiceAudio = new Audio(url);
    await new Promise((ok, no) => { a.onended = ok; a.onpause = ok; a.onerror = () => no(new Error('audio')); a.play().catch(no); });
  }
  function speakOnly(text) {
    if (me.role !== 'citizen' || muted()) return Promise.resolve(); // only the citizen's phone talks (the driver cannot look); the controller and police read

    const t = forSpeech(text);
    if (cloudTTS()) return elevenSpeak(t).catch(err => { console.warn('ElevenLabs:', err.message); return browserSpeak(t); });
    return browserSpeak(t);
  }
  // the browser's list of voices arrives a moment after the page opens: wait for it (at most 2 s)
  const voicesReady = !('speechSynthesis' in window) ? Promise.resolve() : new Promise(ok => {
    if (speechSynthesis.getVoices().length) return ok();
    speechSynthesis.addEventListener('voiceschanged', () => ok(), { once: true });
    setTimeout(ok, 2000);
  });
  // Indian voices only, a woman's first: Edge's Neerja (English) / Swara (Hindi), Windows' Heera / Kalpana, then any
  // Indian voice. An English text with no Indian English voice is read by the Hindi voice (still an Indian accent).
  function indianVoice(hi) {
    const vs = speechSynthesis.getVoices(), FEMALE = /neerja|swara|heera|kalpana|ananya|aarohi|female|google/i, MALE = /ravi|hemant|prabhat|madhur|aarav|kunal|\bmale\b/i;
    const of = l => vs.filter(x => x.lang.replace('_', '-').toLowerCase() === l && !MALE.test(x.name)).sort((a, b) => /natural|online/i.test(b.name) - /natural|online/i.test(a.name));
    const pick = l => of(l).find(x => FEMALE.test(x.name)); // an Indian woman's voice only (never Ravi or Hemant)
    return hi ? pick('hi-in') || pick('en-in') : pick('en-in') || pick('hi-in');
  }
  async function browserSpeak(text) {
    if (!('speechSynthesis' in window)) return;
    await voicesReady;
    return new Promise(done => {
    try {
      stopVoice();
      const u = new SpeechSynthesisUtterance(text), hi = /[ऀ-ॿ]/.test(text);
      const v = indianVoice(hi);
      if (!v) { console.warn('No Indian voice in this browser: open the app in Microsoft Edge (Neerja / Swara voices).'); return done(); }
      u.voice = v;
      u.lang = v.lang; u.rate = hi ? 1 : 1.05;
      u.onend = u.onerror = () => done();
      speechSynthesis.speak(u);
      setTimeout(done, 15000);
    } catch (e) { done(); }
    });
  }
  function setLang(l) {
    lang = l; if (typeof voskModel === 'function' && !panel.hidden) voskModel(l); try { localStorage.setItem('saarthi-assist-lang', l); } catch (e) { /* storage blocked */ }
    panel.querySelectorAll('.assist-lang button').forEach(b => b.classList.toggle('on', b.dataset.l === l));
    if (rec) rec.lang = l;
  }
  // the microphone's sound level while listening (a bar that moves when you speak) and which microphone it is
  let meter = null;
  async function startMeter() {
    stopMeter();
    const bar = panel.querySelector('.assist-level i'), name = panel.querySelector('.assist-micname');
    panel.querySelector('.assist-level').hidden = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const track = stream.getAudioTracks()[0];
      name.textContent = `Microphone: ${track && track.label ? track.label : 'default'}`;
      const ac = new (window.AudioContext || window.webkitAudioContext)(), an = ac.createAnalyser();
      an.fftSize = 512; ac.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      meter = { stream, ac, peak: 0, raf: 0 };
      const tick = () => {
        an.getByteTimeDomainData(buf);
        let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128));
        meter.peak = Math.max(meter.peak, m);
        bar.style.width = `${Math.min(100, m * 1.6)}%`;
        meter.raf = requestAnimationFrame(tick);
      };
      tick();
    } catch (e) { name.textContent = 'Microphone: not available (blocked or none connected)'; }
  }
  function stopMeter() {
    if (!meter) return;
    cancelAnimationFrame(meter.raf); meter.stream.getTracks().forEach(t => t.stop()); try { meter.ac.close(); } catch (e) { /* closed */ }
    const peak = meter.peak; meter = null;
    panel.querySelector('.assist-level').hidden = true;
    return peak;
  }
  // One press of the mic = one listening session of up to 20 s. The browser's speech engine stops after a second of
  // silence (or has a hiccup); within the session it is simply started again, quietly, until something is said.
  const SESSION_MS = 20000;
  let session = null, live = null;
  function endSession() { const peak = stopMeter() || 0; session = null; micBtn.classList.remove('on'); if (live && live.classList.contains('interim')) live.remove(); live = null; return peak; }
  function listenBrowser(retry) {
    if (!SR) { say('Voice is not available in this browser: use Chrome or Edge, or type the command.'); input.focus(); return; }
    if (!retry) {
      if (session || listening) { if (session) session.stopped = true; try { rec.stop(); } catch (e) { /* stopped */ } endSession(); return; } // a second press stops it
      session = { start: Date.now(), stopped: false };
      startMeter();
    }
    if (!session) return;
    stopVoice(); // never listen over its own voice
    rec = new SR(); rec.lang = lang; rec.interimResults = true;
    rec.maxAlternatives = retry || /Edg\//.test(navigator.userAgent) ? 1 : 5; // Edge's speech service refuses more than one guess
    rec.continuous = false; // continuous mode makes Edge fail with a "network" error
    let got = false, err = null;
    rec.onstart = () => { listening = true; micBtn.classList.add('on'); if (!live) live = line('me', '…listening, speak now', 'interim'); };
    rec.onresult = e => {
      const r = e.results[e.results.length - 1];
      let t = r[0].transcript;
      live.textContent = t;
      if (r.isFinal && !t.trim()) { live.textContent = '…listening, speak now'; return; } // silence comes back as an empty result
      if (r.isFinal) {
        // the speech engine's guesses: take the one that names the most real roads / places of this map
        const alts = [...r].map(a => a.transcript).filter(x => x.trim());
        const fit = x => namesIn(x).reduce((s, n) => s + n.s, 0);
        t = alts.reduce((a, b) => (fit(b) > fit(a) + 0.2 ? b : a), alts[0] || t);
        got = true; live.classList.remove('interim'); rec.stop();
        live.textContent = t;
        const ns = namesIn(t);
        if (ns.length) { const h = document.createElement('span'); h.className = 'al-heard'; h.textContent = `≈ ${ns.map(n => n.name).join(' · ')}`; live.appendChild(h); }
        live = null; endSession();
        handle(t, true);
      }
    };
    rec.onerror = e => { err = e.error; };
    rec.onend = () => {
      listening = false;
      if (got || !session) return;
      if (err === 'not-allowed' || err === 'service-not-allowed') { endSession(); say(L('The microphone is blocked. Click the lock icon in the address bar, set Microphone to Allow, reload, and try again. Or type the command.', 'माइक्रोफ़ोन बंद है। एड्रेस बार में ताले के निशान से माइक्रोफ़ोन “Allow” कीजिए, पेज रीलोड करके फिर बोलिए।')); return; }
      if (err === 'audio-capture') { endSession(); say(L('No microphone was found. Connect one, or type the command.', 'कोई माइक्रोफ़ोन नहीं मिला। माइक लगाइए या कमांड टाइप कीजिए।')); return; }
      // silence, a hiccup of the speech service, anything else: keep listening, quietly, until the session is over
      if (!session.stopped && !panel.hidden && Date.now() - session.start < SESSION_MS) { setTimeout(() => listenBrowser(true), 150); return; }
      const peak = endSession();
      if (panel.hidden) return;
      line('bot', peak < 6
        ? L('I could not hear any sound from the microphone: check it is not muted. Tap the mic to try again.', 'माइक्रोफ़ोन से कोई आवाज़ नहीं आई: देखिए कि म्यूट तो नहीं है। फिर से माइक दबाइए।')
        : L('Tap the mic to speak again.', 'फिर बोलने के लिए माइक दबाइए।'));
    };
    try { rec.start(); } catch (e) { /* already started */ }
  }
  // ------------------------------------------------------------------ offline speech: Whisper on this computer
  // The model (models/, vendor/) is downloaded once with `python tools/get_speech_model.py`. Without it the
  // browser's own online speech service is used instead (listenBrowser above).
  // Whisper small hears Indian accents and road names better than base (about 8-12 s a command instead of 3);
  // base is the fallback when small is not downloaded.
  let haveModel = false, whisper = null, recSession = null, whisperModel = 'onnx-community/whisper-small';
  const hasModel = m => fetch(`models/${m}/config.json`, { method: 'HEAD' }).then(r => r.ok).catch(() => false);
  hasModel(whisperModel).then(ok => ok || hasModel(whisperModel = 'onnx-community/whisper-base')).then(ok => { haveModel = ok; });
  const statusEl = () => panel.querySelector('.assist-status');
  function status(text) { const el = statusEl(); if (!el) return; el.hidden = !text; el.textContent = text || ''; }
  function whisperInit() {
    if (whisper) return whisper;
    whisper = { ready: false, failed: false, jobs: new Map(), id: 0, worker: null };
    try {
      const w = new Worker('js/whisper-worker.js', { type: 'module' });
      whisper.worker = w;
      w.onmessage = e => {
        const m = e.data;
        if (m.type === 'progress' && !whisper.ready) status(L(`Loading the voice model… ${Math.round(m.progress || 0)}%`, `वॉइस मॉडल लोड हो रहा है… ${Math.round(m.progress || 0)}%`));
        else if (m.type === 'ready') { whisper.ready = true; status(''); }
        else if (m.type === 'error') { whisper.failed = true; status(''); console.warn('Whisper:', m.message); }
        else if (m.type === 'text') { const j = whisper.jobs.get(m.id); whisper.jobs.delete(m.id); if (j) j(m); }
      };
      w.onerror = err => { whisper.failed = true; status(''); console.warn('Whisper worker:', err.message); for (const j of whisper.jobs.values()) j({ text: '' }); whisper.jobs.clear(); };
      w.postMessage({ type: 'load', model: whisperModel });
      status(L('Loading the voice model…', 'वॉइस मॉडल लोड हो रहा है…'));
    } catch (err) { whisper.failed = true; }
    return whisper;
  }
  const transcribe = audio => new Promise(res => {
    const id = ++whisper.id; whisper.jobs.set(id, res);
    whisper.worker.postMessage({ type: 'transcribe', id, audio, language: lang === 'hi-IN' ? 'hindi' : 'english' }, [audio.buffer]);
  });
  // what Whisper sometimes "hears" in silence or noise
  const NOISE = /^(\[.*\]|\(.*\)|thank you\.?|thanks for watching\.?|you\.?|bye\.?|okay\.?|\.+|धन्यवाद।?)$/i;
  const heardLog = []; // the words as heard, before names were corrected (for learning from "no, I meant …")
  function heardText(t) {
    const raw = t;
    t = fixNames(applyLearned(t)); // "Tulsi Mark" → "Tulsi Marg": show the names it understood
    heardLog.push({ raw, fixed: t }); if (heardLog.length > 6) heardLog.shift();
    if (!live) live = line('me', t);
    live.classList.remove('interim'); live.textContent = t;
    const ns = namesIn(t).filter(n => !t.includes(n.name));
    if (ns.length) { const h = document.createElement('span'); h.className = 'al-heard'; h.textContent = `≈ ${ns.map(n => n.name).join(' · ')}`; live.appendChild(h); }
    live = null;
    handle(t, true);
  }
  // Deepgram (controller, online, when the server has its key): the recording as a WAV, with the area's road and
  // place names as key terms so it spells them right. null when it cannot be reached (then the offline model).
  function wavOf(f32, rate) {
    const b = new ArrayBuffer(44 + f32.length * 2), v = new DataView(b);
    const str = (o, x) => { for (let i = 0; i < x.length; i++) v.setUint8(o + i, x.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + f32.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, f32.length * 2, true);
    for (let i = 0; i < f32.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, f32[i])) * 0x7fff, true);
    return b;
  }
  async function deepgram(audio, rate) {
    try {
      const M = mapNames(), kt = [...new Set([...M.roads, ...M.places].map(x => x.name).filter(n => n && n.length > 3))].slice(0, 60);
      const q = new URLSearchParams({ lang });
      kt.forEach(k => q.append('kt', k));
      const r = await fetch(`api/stt?${q}`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wavOf(audio, rate) });
      if (!r.ok) { console.warn('Deepgram: HTTP', r.status); return null; }
      const j = await r.json();
      return { text: j.text || '' };
    } catch (err) { console.warn('Deepgram:', err.message); return null; }
  }
  async function listenWhisper() {
    if (recSession) { recSession.finish(); return; } // a second press: stop and use what was said so far
    stopVoice(); // never listen over its own voice
    if (!cloudSTT()) whisperInit();
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { say(L('The microphone is blocked or missing. Click the lock icon in the address bar, set Microphone to Allow, reload, and try again. Or type the command.', 'माइक्रोफ़ोन बंद है या नहीं मिला। एड्रेस बार में ताले के निशान से माइक्रोफ़ोन “Allow” कीजिए, पेज रीलोड करके फिर बोलिए।')); return; }
    const ac = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    const src = ac.createMediaStreamSource(stream), proc = ac.createScriptProcessor(4096, 1, 1), mute = ac.createGain();
    mute.gain.value = 0;
    const lvl = panel.querySelector('.assist-level'), bar = lvl.querySelector('i');
    lvl.hidden = false;
    const track = stream.getAudioTracks()[0]; panel.querySelector('.assist-micname').textContent = `Microphone: ${track && track.label ? track.label : 'default'}${cloudSTT() ? ' · speech to text: Deepgram' : ''}`;
    micBtn.classList.add('on');
    live = line('me', L('…listening, speak now', '…सुन रहा हूँ, बोलिए'), 'interim');
    const chunks = [], pre = [], t0 = performance.now(), rate = ac.sampleRate;
    let started = false, lastVoice = 0, floor = 0.003, peak = 0, startAt = 0, total = 0, voiceLen = 0;
    const s = recSession = { done: false, busy: false, upTo: 0, text: '' };
    const joined = () => { const a = new Float32Array(total); let o = 0; for (const c of chunks) { a.set(c, o); o += c.length; } return a; };
    // the words so far, while you are still speaking (Whisper on what was said up to now, about every second)
    // live words while you speak: the browser's own recogniser, for display only (Whisper makes the final text)
    function liveWords() {
      if (!SR || s.done || s.srFailed) return;
      let r2;
      try { r2 = new SR(); } catch (e) { s.srFailed = true; return; }
      s.sr = r2; r2.lang = lang; r2.interimResults = true; r2.continuous = false; r2.maxAlternatives = 1;
      r2.onresult = e => {
        const t = [...e.results].map(x => x[0].transcript).join(' ').replace(/\s+/g, ' ').trim();
        if (t) { s.srWorks = true; if (!s.done && live && live.classList.contains('interim')) live.textContent = `${t} …`; }
      };
      r2.onerror = e => { if (e.error !== 'no-speech' && e.error !== 'aborted') s.srFailed = true; };
      r2.onend = () => { if (!s.done && !s.srFailed) setTimeout(liveWords, 100); }; // keep it going until you stop
      try { r2.start(); } catch (e) { s.srFailed = true; }
    }
    // live words from Vosk: finished phrases + the phrase being said now
    const vm = vosk.models[lang === 'hi-IN' ? 'hi' : 'en'];
    const showLive = () => { const t = [...(s.vDone || []), s.vNow || ''].join(' ').replace(/\s+/g, ' ').trim(); if (t && !s.done && live && live.classList.contains('interim')) live.textContent = `${t} …`; };
    if (vm) vm.then(model => {
      if (!model || s.done) { if (!model) liveWords(); return; }
      try {
        const kr = new model.KaldiRecognizer(rate);
        kr.on('partialresult', m => { s.vNow = m.result.partial; showLive(); });
        kr.on('result', m => { if (m.result.text) { (s.vDone = s.vDone || []).push(m.result.text); s.vNow = ''; showLive(); } });
        s.vrec = kr;
        for (const c of chunks) kr.acceptWaveformFloat(c, rate); // what was said before it was ready
      } catch (err) { console.warn('Vosk:', err); liveWords(); }
    }); else liveWords();
    function partial() {
      if (!whisper) return; // Deepgram makes the text: no offline passes while speaking
      if (s.vrec || (vm && performance.now() - t0 < 2500)) return; // Vosk is typing the words
      if (SR && !s.srFailed && (s.srWorks || performance.now() - t0 < 2500)) return; // the browser is showing the words: keep the CPU for the final pass
      if (s.busy || s.done || !whisper.ready || total - s.upTo < rate * 0.9) return;
      if (performance.now() - lastVoice > 250) return; // gone quiet: the end is near, leave the CPU free for the final pass
      s.busy = true;
      const upTo = total, upToVoice = voiceLen;
      transcribe(joined()).then(m => {
        s.busy = false;
        const t = String(m.text || '').replace(/\s+/g, ' ').trim();
        if (!t || NOISE.test(t)) return;
        s.upTo = upTo; s.text = t; s.voiceUpTo = upToVoice;
        if (!s.done && live && live.classList.contains('interim')) live.textContent = `${t} …`;
        if (s.done && s.onPartial) s.onPartial();
      });
    }
    proc.onaudioprocess = ev => {
      if (s.done) return;
      const d = ev.inputBuffer.getChannelData(0);
      let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
      const rms = Math.sqrt(sum / d.length), now = performance.now();
      peak = Math.max(peak, rms);
      bar.style.width = `${Math.min(100, rms * 1200)}%`;
      if (!started) { floor = floor * 0.9 + Math.min(rms, 0.05) * 0.1; pre.push(new Float32Array(d)); if (pre.length > 4) pre.shift(); }
      const voice = rms > Math.max(0.01, floor * 3);
      if (voice && !started) { started = true; startAt = now; for (const p of pre) { chunks.push(p); total += p.length; } }
      if (started) { const c = new Float32Array(d); chunks.push(c); total += d.length; if (s.vrec) try { s.vrec.acceptWaveformFloat(c, rate); } catch (e) { /* skip */ } }
      if (voice) { lastVoice = now; voiceLen = total; }
      if (started) partial();
      if (started && now - lastVoice > 900) s.finish();             // you stopped speaking
      else if (started && now - startAt > 15000) s.finish();         // at most 15 s at a time
      else if (!started && now - t0 > 20000) s.finish();             // nothing said in 20 s
    };
    src.connect(proc); proc.connect(mute); mute.connect(ac.destination);
    s.finish = async () => {
      if (s.done) return;
      s.done = true; recSession = null;
      if (s.sr) try { s.sr.abort(); } catch (e) { /* stopped */ }
      if (s.vrec) try { s.vrec.remove(); } catch (e) { /* gone */ }
      try { proc.disconnect(); src.disconnect(); } catch (e) { /* gone */ }
      stream.getTracks().forEach(t => t.stop()); try { ac.close(); } catch (e) { /* closed */ }
      micBtn.classList.remove('on'); lvl.hidden = true;
      if (!started || panel.hidden) {
        if (live) live.remove(); live = null;
        if (!panel.hidden) line('bot', peak < 0.003 ? L('I could not hear any sound from the microphone: check it is not muted. Tap the mic to try again.', 'माइक्रोफ़ोन से कोई आवाज़ नहीं आई: देखिए कि म्यूट तो नहीं है। फिर से माइक दबाइए।') : L('Tap the mic to speak again.', 'फिर बोलने के लिए माइक दबाइए।'));
        return;
      }
      // the last live result already covers everything you said: use it, no need to wait for another pass
      const covered = () => s.text && s.voiceUpTo >= voiceLen;
      if (s.busy) await new Promise(r => { s.onPartial = r; setTimeout(r, 8000); }); // a live pass is running: its result may be all we need
      let m;
      if (covered()) m = { text: s.text };
      else {
        const typed = [...(s.vDone || []), s.vNow || ''].join(' ').replace(/\s+/g, ' ').trim(); // the live words stay until the final text replaces them
        if (live) live.textContent = typed ? `${typed} …` : s.text ? `${s.text} …` : cloudSTT() || (whisper && whisper.ready) ? L('…understanding', '…समझ रहा हूँ') : L('…loading the voice model, then understanding', '…वॉइस मॉडल लोड हो रहा है, फिर समझूँगा');
        if (cloudSTT()) m = await deepgram(joined(), rate); // Deepgram; the offline model if it cannot be reached
        if (!m) { whisperInit(); m = whisper.failed ? { text: '' } : await transcribe(joined()); }
      }
      const t = String(m.text || '').replace(/\s+/g, ' ').trim();
      if (whisper && whisper.failed && SR) { if (live) live.remove(); live = null; status(''); listenBrowser(); return; } // the model could not run here: the browser's speech instead
      if (!t || NOISE.test(t)) { if (live) live.remove(); live = null; line('bot', L('I could not make out the words. Tap the mic and say it again.', 'शब्द समझ नहीं आए। माइक दबाकर फिर बोलिए।')); return; }
      heardText(t);
      void rate;
    };
  }
  // ------------------------------------------------------------------ live typing: Vosk (streaming, offline)
  // A small streaming model (Indian English and Hindi) that gives the words as you say them, for the bubble while
  // you speak. Whisper still makes the final text the assistant acts on. Files: vendor/vosk/vosk.js, models/vosk/*.tar.gz.
  const vosk = { lib: null, models: {} };
  let haveVosk = false;
  fetch('models/vosk/en.tar.gz', { method: 'HEAD' }).then(r => { haveVosk = r.ok; }).catch(() => {});
  function voskLib() {
    if (vosk.lib) return vosk.lib;
    vosk.lib = window.Vosk ? Promise.resolve(window.Vosk) : new Promise((ok, no) => {
      const sc = document.createElement('script'); sc.src = 'vendor/vosk/vosk.js';
      sc.onload = () => ok(window.Vosk); sc.onerror = no; document.head.appendChild(sc);
    });
    return vosk.lib;
  }
  function voskModel(l) {
    const key = l === 'hi-IN' ? 'hi' : 'en';
    if (!haveVosk) return Promise.resolve(null);
    if (!vosk.models[key]) vosk.models[key] = voskLib().then(V => V.createModel(`models/vosk/${key}.tar.gz`, -1)).catch(err => { console.warn('Vosk:', err); return null; });
    return vosk.models[key];
  }
  // the mic: the offline model when it is on this computer, the browser's speech service otherwise
  function listen() {
    if ((cloudSTT() || (haveModel && !(whisper && whisper.failed))) && window.isSecureContext) return listenWhisper();
    return listenBrowser();
  }
  function open(show = true) {
    panel.hidden = !show;
    if (show && !log.children.length) {
      const recent = mem.chat.filter(c => Date.now() - c.t < 12 * 3600e3).slice(-12); // today's conversation, remembered
      for (const c of recent) line(c.who, c.text, 'old');
      if (recent.length) line('bot', L('Earlier today. I remember what we talked about.', 'आज की पिछली बातचीत। मुझे याद है।'), 'sep');
      line('bot', app.hello); // written, not spoken, so the mic can listen straight away
    }
    if (show && haveModel && !cloudSTT()) whisperInit(); // start loading the models as soon as the panel opens
    if (show && haveBrain) brainInit();
    if (show) voskModel(lang);
  }
  micBtn.addEventListener('click', () => listen());
  panel.querySelector('[data-close]').addEventListener('click', () => { if (recSession) { open(false); recSession.finish(); } if (session) { session.stopped = true; try { rec.stop(); } catch (e) { /* stopped */ } endSession(); } open(false); });
  panel.querySelectorAll('.assist-lang button').forEach(b => b.addEventListener('click', () => setLang(b.dataset.l)));
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && input.value.trim()) { handle(input.value.trim()); input.value = ''; } });
  panel.querySelector('.assist-ex').addEventListener('click', e => { const b = e.target.closest('button'); if (b) handle(b.textContent); });

  // Hindi in, Hindi out: a command said or typed in Hindi (or with the हिंदी button on) gets its reply in Hindi
  let HI = false, lastSpoken = false;
  const L = (en, hi) => (HI && hi ? hi : en);
  function handle(said, spoken) {
    if (!spoken) line('me', said);
    HI = /[ऀ-ॿ]/.test(said) || lang === 'hi-IN';
    lastSpoken = !!spoken;
    remember('me', said);
    said = applyLearned(said);
    const t = norm(said);
    if (!t) return;
    if (pending) {
      const p = pending; pending = null;
      if (p.choose) { // which of these did you mean?
        const it = best(t, p.choose, x => x.name, 0.3);
        if (it) { reply(p.then(it)); return; }
        if (NO.test(t)) { say(L('OK, cancelled. Nothing was changed.', 'ठीक है, रद्द कर दिया। कुछ नहीं बदला।')); return; }
      } else {
        // a change to what was asked ("make it 2 hours", "nahi, aadha ghanta", "because of a protest"): the same
        // request with the new details, asked once more
        const fix = p.said && correctionOf(t, p.said);
        if (fix) { route(norm(fix), fix); return; } // "no, I meant Tulsi Marg": the same request on that road
        const ch = p.said && changeOf(t);
        if (ch) { const merged = mergeChange(p.said, ch); route(norm(merged), merged); return; }
        if (YES.test(t)) { try { p.run(); if (p.said) { mem.done.push({ t: Date.now(), text: p.said, area: areaNow() }); saveMem(); } } catch (err) { console.error(err); say(L('That did not work. Please do it on the screen.', 'यह नहीं हो पाया। कृपया स्क्रीन पर करें।')); } return; }
        if (NO.test(t)) { say(L('OK, cancelled. Nothing was changed.', 'ठीक है, रद्द कर दिया। कुछ नहीं बदला।')); return; }
      } // otherwise: a new command instead
    }
    if (/^(help|what can i say|commands|madad|kya bol sakte|kya kar sakte)/.test(t)) { say(L(`You can say, for example: ${app.examples.slice(0, 4).map(x => `“${x}”`).join(', ')}.`, `आप ऐसे बोल सकते हैं: ${app.examples.slice(0, 4).map(x => `“${x}”`).join(', ')}।`)); return; }
    if (/satellite|sateli/.test(t) && window.SAARTHI_BASEMAP) { window.SAARTHI_BASEMAP.mode = 'satellite'; syncMapSel(); say(L('Satellite view.', 'सैटेलाइट व्यू।')); return; }
    if (/(street|normal) map|map view|show map/.test(t) && window.SAARTHI_BASEMAP) { window.SAARTHI_BASEMAP.mode = 'streets'; syncMapSel(); say(L('Street map.', 'स्ट्रीट मैप।')); return; }
    if (/(plain|no) map|roads only/.test(t) && window.SAARTHI_BASEMAP) { window.SAARTHI_BASEMAP.mode = 'off'; syncMapSel(); say(L('Roads only.', 'सिर्फ़ सड़कें।')); return; }
    if (/^(open )?history|records/.test(t)) { const a = $('.apphead a[href^="history.html"]'); if (a) { a.click(); say(L('History opened in a new tab.', 'हिस्ट्री नए टैब में खुल गई।')); return; } }
    if (memoryTalk(t)) return;
    route(t, said);
  }
  // What was meant: the brain (meaning of the sentence, any phrasing, English / Hindi / Hinglish) picks the action;
  // the action then reads the road, place, time and reason from the sentence. Questions and anything that is not an
  // action are answered from the live situation.
  async function route(t, said) {
    said = withMemory(said); t = norm(said);
    lastSaid = said;
    noteRoad(said);
    const tryAction = text => { try { return app.handle(norm(text), text); } catch (err) { console.error(err); return L('Something went wrong with that command. Please try it on the screen.', 'इस कमांड में गड़बड़ हुई। कृपया स्क्रीन पर करें।'); } };
    let u = null;
    if (haveBrain) { brainInit(); try { u = await understand(said); } catch (err) { console.warn('brain:', err); } }
    const sure = u && u.score >= BRAIN_SURE && u.score - u.second >= 0.01;
    const ans = u && sure && app.answer && app.answer[u.intent];
    if (ans && !tryWords(t)) { reply(ans()); return; } // a question: answered from the live situation
    let r = null;
    if (sure && !ans) {
      const it = app.intents.find(i => i.name === u.intent);
      r = tryAction(t === norm(`${it.prefix} ${said}`) ? said : `${it.prefix} ${said}`);
    }
    if (!r) r = tryAction(said);
    if (!r && u && app.answer && app.answer[u.intent] && u.score >= BRAIN_SURE - 0.03) { reply(app.answer[u.intent]()); return; } // a likely question
    reply(r);
  }
  // A reply to "…? Say yes or no" that changes a detail instead: a new time and / or reason, no new action
  let lastSaid = '';
  const TIME_RE = /\b(for\s+)?(\d+(\.\d+)?|one|ek|two|do|three|teen|tin|four|chaar|char|five|paanch|panch|ten|das|fifteen|pandrah|twenty|bees|thirty|tees|forty|fourty|sixty|saath|ninety|nabbe|an|a|half an?|aadha|adha|aadhe|dedh|derh|dhai|dhaai)\s*(hours?|hrs?|ghante|ghanta|ghanton|minutes?|mins?|min|minat)\b(\s*(ke|ki)\s*liye)?/g;
  function changeOf(t) {
    if (tryWords(t)) return null;
    const min = minutesIn(t), reason = (REASONS.find(([, re]) => re.test(t)) || [])[0];
    return min || reason ? { min, reason } : null;
  }
  function mergeChange(orig, { min, reason }) {
    let o = norm(orig);
    if (min) o = `${o.replace(TIME_RE, ' ')} for ${min} minutes`;
    if (reason) {
      o = o.replace(/\b(because of|because|due to|kyunki|ki wajah se|ke karan)\b/g, ' ');
      for (const [, re] of REASONS) o = o.replace(new RegExp(`\\b\\w*(?:${re.source})\\w*\\b`, 'g'), ' ');
      o = `${o} because of ${reason.toLowerCase()}`;
    }
    return o.replace(/\s+/g, ' ').trim();
  }
  // ---- memory helpers
  const allNames = () => { const M = mapNames(); return [...M.roads, ...M.places]; };
  // the words in a sentence that name a map name ("maharaj agrasen marg" in "close maharaj agrasen marg for an hour")
  function spanOf(text, name) {
    const ws = text.split(/\s+/), need = score(text, name).hit || 0, nt = tokens(name);
    if (!need) return null;
    for (let len = 1; len <= ws.length; len++)
      for (let i = 0; i + len <= ws.length; i++) if ((score(ws.slice(i, i + len).join(' '), name).hit || 0) >= need) {
        let a = i, b = i + len;
        while (b < ws.length && nt.includes(ALIAS(norm(ws[b])))) b++; // its "Marg", "Road"
        while (a > 0 && nt.includes(ALIAS(norm(ws[a - 1])))) a--;
        return [a, b];
      }
    return null;
  }
  // a name taught, for this area: the next time those words are heard they mean that name
  function learn(phrase, name) {
    const a = areaNow(), k = norm(phrase);
    if (!k || norm(name) === k) return;
    (mem.learned[a] = mem.learned[a] || {})[k] = name; saveMem(); mapCache = null;
  }
  function applyLearned(text) {
    const taught = Object.entries(mem.learned[areaNow()] || {}).sort((a, b) => b[0].length - a[0].length);
    for (const [ph, nm] of taught) {
      const n = norm(text);
      if (n.includes(norm(nm)) || allNames().some(x => x.name !== nm && norm(x.name).includes(ph) && n.includes(norm(x.name)))) continue; // that name, or a longer one with these words, said in full
      const re = new RegExp(`(^|[^\\w])${ph.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s,.-]+')}(?=$|[^\\w])`, 'i');
      text = text.replace(re, (m, pre) => pre + nm);
    }
    return text;
  }
  // "no, I meant Tulsi Marg" / "nahi, Dadri Road" / "not that one, Sector 18": the request again with that name in
  // place of the one understood. If the first name was misheard, those sounds are learnt as the right name.
  function correctionOf(t, orig) {
    if (!/^(no|nope|nahi|nahin|na|not|galat|wrong|i meant|i mean|mera matlab|matlab|actually|instead)\b/.test(t)) return null;
    let rest = t.replace(/^(no|nope|nahi|nahin|na|galat|wrong|actually)\b\s*/, '').replace(/^(not that( one| road)?|i meant|i mean|mera matlab( tha| hai)?|matlab|instead)\b\s*/, '').replace(/\s+(tha|hai|thi|instead)$/, '').trim();
    if (/\bnot\b.*\bbut\b/.test(rest)) rest = rest.replace(/^.*\bbut\b\s*/, '');
    if (!rest) return null;
    const all = allNames(), inOrig = x => [x.name, ...(x.alt || [])].some(n => score(orig, n).s >= 0.99);
    const now = best(rest, all.filter(x => !inOrig(x)), x => x.name, 0.6);
    if (!now) return null;
    const old = best(orig, all.filter(x => x !== now), x => x.name, 0.34);
    if (!old) return null;
    const span = spanOf(orig, old.name);
    if (!span) return null;
    const h = heardLog.slice().reverse().find(x => norm(x.fixed) === norm(orig)), raw = h ? h.raw : orig; // the words as heard (or typed)
    const rs = spanOf(raw, old.name), heard = rs ? raw.split(/\s+/).slice(rs[0], rs[1]).join(' ') : null;
    if (heard && norm(heard) !== norm(old.name) && heard.split(/\s+/).length <= 5) learn(heard, now.name);
    const ws = orig.split(/\s+/); ws.splice(span[0], span[1] - span[0], now.name);
    return ws.join(' ');
  }
  // "close it", "show that road", "usko kholo": the road talked about last
  const REF = /\b(it|that road|this road|the same road|same road|that one|there|wahi sadak|wahi road|wahan|vahan|usko|use|isko|ise|us sadak|us road|wo sadak|woh sadak|vo sadak)\b/;
  const ROAD_VERB = /(close|band|block|shut|show|dikhao|zoom|crash|accident|re ?open|^open|khol|extend|badha|clear|green|report|take me|go to|le chalo|how long|kab tak|kab khul|when)/;
  function withMemory(said) {
    const t = norm(said), r = mem.road;
    if (!r || r.area !== areaNow() || !REF.test(t) || !ROAD_VERB.test(t)) return said;
    if (namesIn(t).some(n => n.s >= 0.6)) return said; // a name was said
    const C = window.SAARTHI_CONSOLE;
    if (C && C.state.pick && C.state.pick.ids && C.state.pick.ids.length && /^(close|band|block|shut)/.test(t)) return said; // the road chosen on the map
    return t.replace(REF, r.text);
  }
  function noteRoad(said) {
    const ns = namesIn(norm(said)).filter(n => n.s >= 0.6);
    if (ns.length) { mem.road = { text: ns[0].name, area: areaNow() }; saveMem(); }
  }
  // teaching a name, asking what was done, "same for …", forgetting
  function memoryTalk(t) {
    const all = allNames();
    const m = t.match(/^(?:please )?(?:remember (?:that )?)?(?:when i say|if i say|jab (?:main|mai|me) (?:bolu|bolun|kahu|kahun|bolta hoon)|agar (?:main|mai) (?:bolu|bolun))\s+(.+?)\s+(?:i mean|it means|that means|mera matlab|to matlab|matlab)\s+(?:hai\s+)?(.+?)(?:\s+(?:hai|se hai))?$/)
      || t.match(/^(?:remember (?:that )?)?(.+?)\s+(?:means|ka matlab hai|ka matlab|is the same as|is also called)\s+(.+?)(?:\s+hai)?$/);
    if (m && all.length && m[1].split(' ').length <= 6) {
      const it = best(m[2], all, x => x.name, 0.5);
      if (!it) { say(L(`I could not find “${m[2]}” on this map.`, `“${m[2]}” इस मैप पर नहीं मिला।`)); return true; }
      learn(m[1], it.name);
      say(L(`Got it: when you say “${m[1]}”, I will take it as ${it.name}.`, `ठीक है: जब आप “${m[1]}” बोलेंगे, मैं उसे ${it.name} समझूँगा।`));
      return true;
    }
    if (/^(forget everything|forget all|clear (your |the )?memory|reset (your )?memory|sab bhool jao|memory clear)/.test(t)) {
      Object.assign(mem, blankMem()); saveMem(); mapCache = null;
      say(L('Done: I have forgotten our conversation and the names you taught me.', 'हो गया: बातचीत और सिखाए नाम भूल गया।')); return true;
    }
    if (/^(what (did|have) i (ask|asked|say|said|do|done|close|closed)|what (have|did) (we|you) do(ne)?|what do you remember|my last (command|request)|maine kya (kaha|bola|kiya)|humne kya kiya|kya yaad hai|tumhe kya yaad hai)/.test(t)) {
      const done = mem.done.filter(d => d.area === areaNow()).slice(-5), taught = Object.entries(mem.learned[areaNow()] || {});
      const asked = mem.chat.filter(c => c.who === 'me').slice(-6, -1).map(c => c.text);
      const parts = [];
      parts.push(done.length ? L(`Done today: ${done.map(d => `${hhmm(d.t)} “${d.text}”`).join('; ')}.`, `आज किया: ${done.map(d => `${hhmm(d.t)} “${d.text}”`).join('; ')}।`)
        : asked.length ? L(`You last asked: ${asked.map(x => `“${x}”`).join(', ')}.`, `आपने पूछा था: ${asked.map(x => `“${x}”`).join(', ')}।`) : L('We have not done anything yet.', 'अभी कुछ नहीं किया।'));
      if (mem.road && mem.road.area === areaNow()) parts.push(L(`The road we last talked about: ${mem.road.text}.`, `पिछली बार की सड़क: ${mem.road.text}।`));
      const evs = (mem.events || []).filter(e => e.area === areaNow()).slice(-3).reverse();
      if (evs.length) parts.push(L(`Last events: ${evs.map(e => `${e.at} ${e.type === 'closure' ? `${e.where} closed` : `${e.title.toLowerCase()} on ${e.where}`}${e.ended === 'gone' ? ' (no longer in force)' : e.ended ? ` (${e.type === 'closure' ? 'reopened' : 'cleared'} ${e.ended})` : e.until ? ` (until ${e.until})` : ''}`).join('; ')}.`, `पिछली घटनाएँ: ${evs.map(e => `${e.at} ${e.where}`).join('; ')}।`));
      if (taught.length) parts.push(L(`Names you taught me: ${taught.map(([a, b]) => `“${a}” = ${b}`).join(', ')}.`, `आपके सिखाए नाम: ${taught.map(([a, b]) => `“${a}” = ${b}`).join(', ')}।`));
      say(parts.join(' ')); return true;
    }
    // "do the same for Dadri Road", "same on Sector 18", "wahi Tulsi Marg ke liye"
    if (/^(do (the )?same|same( thing)?|wahi|vahi|yahi)\b/.test(t)) {
      const last = [...mem.done].reverse().find(d => d.area === areaNow()), now = best(t, all, x => x.name, 0.6);
      for (const base of [lastSaid, last && last.text]) { // the last request, else the last thing done
        if (!base || !now) continue;
        const old = best(base, all.filter(x => x !== now), x => x.name, 0.34), span = old && spanOf(base, old.name);
        if (span) { const ws = base.split(/\s+/); ws.splice(span[0], span[1] - span[0], now.name); const cmd = ws.join(' '); route(norm(cmd), cmd); return true; }
      }
    }
    return false;
  }
  // a clear action word in the sentence itself: the action, not a chat
  const tryWords =t => /^(close|band|block|shut|send|bhej|draft|crash|ambulance|report|take me|start|end trip|accept|turn)\b/.test(t);
  // a reply; a question (yes / no, or which one) is followed by listening again, so no extra mic click
  function reply(r) {
    if (!r) r = L(`Sorry, I did not get that. Try: “${app.examples[0]}”.`, `माफ़ कीजिए, समझ नहीं आया। ऐसे बोलिए: “${app.examples[0]}”।`);
    if (typeof r === 'string') { say(r); return; }
    const done = say(r.say);
    if (r.confirm) pending = { run: r.confirm, said: lastSaid };
    if (r.choose) pending = { choose: r.choose, then: r.then };
    if ((r.confirm || r.choose) && lastSpoken && (SR || haveModel)) done.then(() => { if (!listening && !recSession) listen(); });
  }
  const syncMapSel = () => { const s = $('#c-map'); if (s && window.SAARTHI_BASEMAP) s.value = window.SAARTHI_BASEMAP.mode; };
  const ask = (en, hi, run) => ({ say: L(`${en} Say “yes”, or “no”.`, `${hi} “हाँ” या “नहीं” बोलिए।`), confirm: run });
  const after = (ms, fn) => setTimeout(fn, ms);

  // ------------------------------------------------------------------ controller
  function controllerApp() {
    const CON = () => window.SAARTHI_CONSOLE;
    const roadNames = () => mapNames().roads;
    const touches = (Lk, R) => R.links.some(M => M.from === Lk.to || M.to === Lk.to || M.from === Lk.from || M.to === Lk.from);
    // where "near / at / ke paas" is in what was said (the road after it is only the landmark)
    const nearAt = t => { const k = t.split(' ').findIndex(w => /^(near|at|by|towards|paas|pass|nikat|kareeb|karib|saamne|samne|outside|bahar)$/.test(w)); return k; };
    const bestScore = (t, it) => Math.max(score(t, it.name).s, ...(it.alt || []).map(a => score(t, a).s));
    // the road said, and (if a second road or a place is named) the stretch next to it. { ask } when the road itself was not understood.
    function roadIn(t) { // and remembered, for "close it", "reopen it" later
      const r = roadIn0(t);
      if (r && r.name && !r.ask) { mem.road = { text: r.near ? `${r.name} near ${r.near}` : r.name, area: areaNow() }; saveMem(); }
      return r;
    }
    function roadIn0(t) {
      const all = roadNames(), a = best(t, all), pl = placeIn(t);
      // a place: "the road near DLF Mall", "Dadri Road near the Max Hospital", "crash at Sector 18"
      if (pl && (!a || bestScore(t, pl) > bestScore(t, a) || nearAt(t) >= 0)) {
        const onRoad = a && !(nearAt(t) >= 0 && score(t, a.name).first > nearAt(t)) ? a : null;
        const Lk = roadNear(pl.x, pl.y, onRoad ? onRoad.links : null);
        if (Lk) {
          const nm = Lk.name && !GENERIC_ROAD.test(Lk.name) ? plainRoad(Lk.name) : null;
          return { name: nm || `the road next to ${pl.name}`, near: nm ? pl.name : null, link: Lk.id, sim: CON().sim };
        }
      }
      if (!a) return null;
      const n = nearAt(t), ra = score(t, a.name);
      if (n >= 0 && ra.first > n) { // the best name is the landmark ("… near Tulsi Marg"): the road is in the words before "near"
        const before = t.split(' ').slice(0, n).join(' '), b0 = best(before, all.filter(x => x !== a), x => x.name, 0.34);
        if (b0) return atRoad(b0, a);
      }
      if (n >= 0 && ra.first > n) { // only the landmark was understood: which road at it?
        const opts = all.filter(x => x !== a && x.links.some(Lk => touches(Lk, a))).slice(0, 5);
        if (opts.length) return { ask: true, landmark: a, opts };
      }
      const rest = all.filter(x => x !== a && !x.name.includes(a.name) && !a.name.includes(x.name)), b = best(t, rest); // not its own underpass / service road
      let pick = b ? a.links.find(Lk => touches(Lk, b)) : null;
      if (!pick) pick = a.links.slice().sort((p, q) => q.length - p.length)[0];
      return { name: a.name, near: b && pick && touches(pick, b) ? b.name : null, link: pick.id, sim: CON().sim };
    }
    const atRoad = (road, landmark) => { const pick = road.links.find(Lk => touches(Lk, landmark)) || road.links[0]; return { name: road.name, near: landmark.name, link: pick.id, sim: CON().sim }; };
    const sites = () => { const s = $('#f-new select[name="site"]'); return s ? [...s.options].filter(o => o.value).map(o => ({ key: o.value, name: o.textContent })) : []; };
    const noAdvisory = t => /without (the )?advisory|dont send|do not send|no advisory|bina advisory|advisory mat|advisory nahi/.test(t);
    // log it, then send the drafted advisory straight away (one "yes" for both, unless asked not to)
    function submitAndSend(t, what, whatHi) {
      $('#f-new button[type="submit"]').click();
      const made = (CON().incidents || [])[0]; if (made) { mem.inc = { id: made.id, area: areaNow() }; saveMem(); }
      after(350, () => {
        if (noAdvisory(t) || $('#p-draft').hidden) { say(L(`${what}. The advisory draft is open: say “send advisory” when ready.`, `${whatHi}। एडवाइज़री का ड्राफ़्ट खुला है: भेजने के लिए “एडवाइज़री भेजो” बोलिए।`)); return; }
        const title = $('#d-title').value; $('#d-send').click();
        say(L(`${what}, and the advisory “${title}” is sent to drivers within 500 metres and the police of the area.`, `${whatHi}, और एडवाइज़री “${title}” 500 मीटर के अंदर के ड्राइवरों और इलाके की पुलिस को भेज दी गई।`));
      });
    }
    const andSend = t => (noAdvisory(t) ? ['', ''] : [' and send the advisory to drivers', ' और ड्राइवरों को एडवाइज़री भेजूँ']);
    const whichRoad = (r, t, go) => ({
      say: L(`I understood ${r.landmark.name}, but not the road at it. Which one: ${r.opts.map(o => o.name).join(', ')}?`, `${r.landmark.name} समझ आया, पर उसके पास कौन सी सड़क? ${r.opts.map(o => o.name).join(', ')}?`),
      choose: r.opts, then: road => go(atRoad(road, r.landmark)),
    });
    function closure(t) {
      const reason = (REASONS.find(([, re]) => re.test(t)) || ['Other'])[0];
      const mins = minutesIn(t) || 60;
      $('.ctypes button[data-type="closure"]').click();
      const site = best(t, sites(), x => x.name, 0.99);
      const go = (r, siteKey, siteName) => {
        if (siteKey) setSel($('#f-new').site, siteKey); else CON().prefillClosure(r.link, reason);
        const f2 = $('#f-new');
        if ([...f2.reason.options].some(o => o.value === reason)) setSel(f2.reason, reason);
        const m = closest(f2.mins, mins), where = siteName || (r.near ? `${r.name} near ${r.near}` : r.name), [s, sh] = andSend(t);
        const [pe, ph] = pastNote(where);
        return ask(`Close ${where} for ${m} minutes (${reason})${s}?${pe}`, `${where} ${m} मिनट के लिए बंद करूँ (${RHI[reason] || reason})${sh}?${ph}`, () => submitAndSend(t, `Done: ${where} is closed`, `हो गया: ${where} बंद है`));
      };
      if (site) return go(null, site.key, site.name);
      const r = roadIn(t);
      if (!r) return L('Which road? Say for example: “close Tulsi Marg for one hour because of waterlogging”.', 'कौन सी सड़क? ऐसे बोलिए: “तुलसी मार्ग एक घंटे के लिए बंद करो, पानी भरा है”।');
      if (r.ask) return whichRoad(r, t, go);
      return go(r);
    }
    function crash(t) {
      const go = r => {
        CON().prefillCrash(r.link);
        const f = $('#f-new');
        if (/\b(all|both|poori|puri|sab|saari|sari)\b/.test(t)) setSel(f.lanes, 'all');
        const m = minutesIn(t); if (m) closest(f.mins, m);
        const where = r.near ? `${r.name} near ${r.near}` : r.name, all = f.lanes.value === 'all', [s, sh] = andSend(t);
        const [pe, ph] = pastNote(where);
        return ask(`Log a crash on ${where}, blocking ${all ? 'all lanes' : 'one lane'}${s}?${pe}`, `${where} पर एक्सीडेंट दर्ज करूँ (${all ? 'सारी लेन' : 'एक लेन'} बंद)${sh}?${ph}`, () => submitAndSend(t, `Crash logged on ${where}`, `${where} पर एक्सीडेंट दर्ज हो गया`));
      };
      const r = roadIn(t);
      if (!r) return L('Where is the crash? Say for example: “crash on Dadri Road, all lanes”.', 'एक्सीडेंट कहाँ है? ऐसे बोलिए: “दादरी रोड पर एक्सीडेंट, सारी लेन”।');
      if (r.ask) return whichRoad(r, t, go);
      return go(r);
    }
    function ambulance(t) {
      $('.ctypes button[data-type="ambulance"]').click();
      const f = $('#f-new');
      const hs = [...f.to.options].map(o => ({ name: o.textContent, v: o.value }));
      const h = best(t, hs, x => x.name, 0.5) || hs[0];
      if (!h) return L('There is no hospital on this map.', 'इस मैप पर कोई अस्पताल नहीं है।');
      setSel(f.to, h.v);
      const froms = [...f.from.options].filter(o => o.value !== 'map').map(o => ({ name: o.textContent, v: o.value }));
      const fr = best(t.replace(/.*\bfrom\b/, ''), froms, x => x.name, 0.5);
      if (fr) setSel(f.from, fr.v);
      const from = f.from.options[f.from.selectedIndex].textContent;
      return ask(`Dispatch an ambulance to ${h.name}, from ${from}? SAARTHI will clear its corridor.`, `${from} से ${h.name} के लिए एम्बुलेंस भेजूँ? SAARTHI रास्ता खाली करवाएगा।`, () => {
        $('#f-new button[type="submit"]').click();
        after(300, () => say(L('Ambulance dispatched. When SAARTHI suggests a light, say “turn light green”.', 'एम्बुलेंस भेज दी गई। जब SAARTHI सिग्नल का सुझाव दे, “लाइट ग्रीन करो” बोलिए।')));
      });
    }
    // the road chosen in the form (from a report): close it for how long was said, and send
    function closeChosen(t) {
      const f = $('#f-new'); if (!f || !$('#f-new button[type="submit"]')) return null;
      const m = minutesIn(t); if (m && f.mins) closest(f.mins, m);
      const reason = (REASONS.find(([, re]) => re.test(t)) || [])[0]; if (reason && f.reason) setSel(f.reason, reason);
      const where = (($('#f-new .sel-roads') || {}).textContent || 'the chosen road').replace(/\s+/g, ' ').trim().slice(0, 80);
      const [s, sh] = andSend(t);
      return ask(`Close ${where}${f.mins ? ` for ${f.mins.value} minutes` : ''}${s}?`, `${where}${f.mins ? ` ${f.mins.value} मिनट के लिए` : ''} बंद करूँ${sh}?`, () => submitAndSend(t, 'Done: the road is closed', 'हो गया: सड़क बंद है'));
    }
    // incidents in force, and which one is meant: the road named, else the one talked about last, else the only one
    const clock = t => window.SAARTHI.fmtClock(t).slice(0, 5);
    const activeIncs = () => ((CON() && CON().incidents) || []).filter(i => !i.done && i.type !== 'ambulance');
    function incidentFor(t) {
      const incs = activeIncs(); if (!incs.length) return null;
      const ns = namesIn(t).filter(n => n.s >= 0.6);
      if (ns.length) return incs.find(i => ns.some(n => i.where.includes(n.name) || n.name.includes(i.where.split(' near ')[0]))) || best(t, incs, i => i.where, 0.6) || { none: ns[0].name };
      const last = mem.inc && mem.inc.area === areaNow() && incs.find(i => i.id === mem.inc.id);
      return last || (incs.length === 1 ? incs[0] : null);
    }
    // Every incident (logged by voice or on the screen) is remembered as an event: what, where, when, until when,
    // when it was cleared. Kept across reloads, so a new request on the same road brings up what happened there.
    const today = () => new Date().toDateString();
    function syncEvents() {
      const C = CON(); if (!C || !C.incidents || !C.sim) return;
      const a = areaNow(); let ch = false;
      for (const inc of C.incidents) {
        const key = `${today()}|${a}|${inc.id}|${Math.round(inc.at)}`;
        let e = mem.events.find(x => x.key === key);
        if (!e) { mem.events.push(e = { key, area: a, day: today(), at: clock(inc.at), type: inc.type, title: inc.title, where: inc.where, reason: inc.reason || null, until: inc.until != null ? clock(inc.until) : null, ended: null, sent: !!inc.sent }); ch = true; }
        if (!inc.done && inc.until != null && clock(inc.until) !== e.until) { e.until = clock(inc.until); ch = true; }
        if (inc.done && !e.ended) { e.ended = inc.until != null ? clock(inc.until) : clock(C.sim.t); ch = true; }
        if (!!inc.sent !== e.sent) { e.sent = !!inc.sent; ch = true; }
      }
      const live = new Set(C.incidents.map(inc => `${today()}|${a}|${inc.id}|${Math.round(inc.at)}`));
      for (const e of mem.events) if (e.area === a && !e.ended && !live.has(e.key)) { e.ended = 'gone'; ch = true; } // the twin restarted (a reload): not in force any more
      if (ch) { mem.events = mem.events.slice(-12); saveMem(); }
    }
    setInterval(syncEvents, 3000);
    const evWhat = e => (e.type === 'closure' ? `${e.where} closed${e.reason ? ` (${e.reason.toLowerCase()})` : ''}` : e.type === 'crash' ? `crash on ${e.where}` : e.type === 'ambulance' ? `ambulance ${e.where}` : `event crowd at ${e.where}`);
    const evText = e => `${e.day === today() ? '' : 'on ' + e.day.slice(4, 10) + ' '}at ${e.at} ${evWhat(e)}${e.ended === 'gone' ? ', no longer in force' : e.ended ? `, ${e.type === 'closure' ? 'reopened' : 'cleared'} ${e.ended}` : e.until ? `, until ${e.until}` : ''}`;
    const evTextHi = e => `${e.at} बजे: ${e.where} पर ${e.reason ? (RHI[e.reason] || e.reason) : e.type === 'crash' ? 'एक्सीडेंट' : e.type === 'ambulance' ? 'एम्बुलेंस' : 'घटना'}${e.ended === 'gone' ? ', अब लागू नहीं' : e.ended ? `, ${e.ended} पर खुला` : ''}`;
    const pastOn = name => { syncEvents(); const n = norm(String(name).split(' near ')[0]); return mem.events.filter(e => e.area === areaNow() && (norm(e.where).includes(n) || n.includes(norm(e.where).split(' near ')[0]))).slice(-2).reverse(); };
    // a request on a road where something happened before: said in the same breath
    const pastNote = name => { const p = pastOn(name); return p.length ? [` Earlier here: ${p.map(evText).join('; ')}.`, ` पहले यहाँ: ${p.map(evTextHi).join('; ')}।`] : ['', '']; };
    function recentEvents(t) {
      syncEvents();
      const ns = namesIn(t).filter(n => n.s >= 0.6), all = mem.events.filter(e => e.area === areaNow());
      const list = (ns.length ? all.filter(e => ns.some(n => norm(e.where).includes(norm(n.name)))) : all).slice(-3).reverse();
      if (!list.length) return ns.length ? L(`Nothing has happened on ${ns[0].name} that I know of.`, `${ns[0].name} पर मेरी जानकारी में कुछ नहीं हुआ।`) : L('No incidents yet that I know of.', 'अभी तक कोई घटना नहीं।');
      return L(`The last ${list.length > 1 ? list.length + ' events' : 'event'}${ns.length ? ` on ${ns[0].name}` : ''}: ${list.map(evText).join('; ')}.`, `पिछली घटनाएँ: ${list.map(evTextHi).join('; ')}।`);
    }
    // roads drawn on the map but not closed: "open it", "remove the marking" takes the drawing away
    const drawn = () => { const p = CON() && CON().state.pick; return p && p.ids && p.ids.length ? p : null; };
    function clearDrawn() { const b = $('#f-new [data-act="clear"]'); if (b) b.click(); else { CON().state.pick.ids = []; CON().renderList(); } return L('Removed the roads marked on the map. Nothing was closed there.', 'मैप पर निशान लगी सड़कें हटा दीं। वहाँ कुछ बंद नहीं था।'); }
    const untilText = inc => L(`${inc.where}: ${inc.title.toLowerCase()} until ${clock(inc.until)}, ${Math.max(0, Math.round((inc.until - CON().sim.t) / 60))} minutes from now.`,
      `${inc.where}: ${clock(inc.until)} तक, अभी से ${Math.max(0, Math.round((inc.until - CON().sim.t) / 60))} मिनट।`);
    const notClosed = (i, verb) => (i && i.none ? L(`${i.none} is not closed: nothing is in force there.`, `${i.none} बंद नहीं है।`)
      : activeIncs().length ? L(`Which one should I ${verb}? In force: ${activeIncs().map(x => x.where).join('; ')}.`, `कौन सा? चालू: ${activeIncs().map(x => x.where).join('; ')}।`)
        : L('Nothing is closed right now.', 'अभी कुछ भी बंद नहीं है।'));
    function reopen(inc) {
      return ask(`Reopen ${inc.where} now (${inc.title.toLowerCase()})?`, `${inc.where} अभी खोल दूँ?`, () => {
        const b = $(`#c-list button[data-a="end"][data-id="${inc.id}"]`);
        if (b) b.click(); else { CON().endIncident(inc); CON().act(`${inc.title}: ${inc.where}`, '', 'Marked cleared', inc.at); CON().renderList(); }
        say(L(`Done: ${inc.where} is open again.`, `हो गया: ${inc.where} फिर से खुल गया।`));
      });
    }
    function extend(inc, m) {
      if (inc.type === 'event') return L('An event crowd cannot be extended by voice yet. Please change it on the screen.', 'इवेंट को आवाज़ से नहीं बढ़ा सकते। स्क्रीन पर बदलिए।');
      const old = inc.until, until = old + m * 60;
      return ask(`Keep ${inc.where} closed ${m} minutes longer, until ${clock(until)}?`, `${inc.where} ${m} मिनट और बंद रखूँ, ${clock(until)} तक?`, () => {
        inc.until = until; if (inc.closure) inc.closure.until = until; if (inc.link && inc.link.blockage) inc.link.blockage.until = until;
        CON().sim.addLog(`Controller: ${inc.title.toLowerCase()} at ${inc.where} extended to ${clock(until)}`, 'info');
        CON().act(`${inc.title}: ${inc.where}`, '', `Extended to ${clock(until)}`, null); CON().renderList(); CON().renderLog();
        mem.inc = { id: inc.id, area: areaNow() }; saveMem();
        say(L(`Done: ${inc.where} stays closed until ${clock(until)}.${inc.sent ? ` The advisory already sent told drivers ${clock(old)}.` : ''}`, `हो गया: ${inc.where} ${clock(until)} तक बंद रहेगा।`));
      });
    }
    const queueBtn = re => $$('.cside button').find(b => re.test(b.textContent.trim()) && b.offsetParent !== null);
    return {
      hello: 'Hello! Tell me what to do, for example “close Lieutenant Vijyant Thapar Marg near Tulsi Marg for one hour because of waterlogging”. Hindi works too.',
      // what each action sounds like (any language, any phrasing): the brain matches a sentence to the closest
      intents: [
        { name: 'close', prefix: 'close', say: ['close Tulsi Marg for one hour', 'shut down the road near DLF Mall', 'block Dadri Road because of a protest', 'stop all traffic on Maharaja Agrasen Marg', 'there is waterlogging on the road, close it', 'barricade the flyover for two hours', 'Tulsi Marg band karo', 'road ko ek ghante ke liye band kar do', 'paani bhar gaya hai sadak rok do', 'तुलसी मार्ग बंद करो', 'सड़क एक घंटे के लिए बंद कर दो'] },
        { name: 'crash', prefix: 'crash on', say: ['there is an accident on Dadri Road', 'log a crash near Max Hospital', 'two cars collided on the expressway', 'a truck broke down and is blocking the lane', 'Dadri road pe accident ho gaya', 'गाड़ियों की टक्कर हुई है', 'एक्सीडेंट हुआ है'] },
        { name: 'ambulance', prefix: 'ambulance', say: ['send an ambulance to the hospital', 'dispatch an emergency vehicle', 'a patient must reach Max Hospital quickly', 'ambulance bhejo', 'एम्बुलेंस भेजो', 'मरीज को अस्पताल पहुंचाना है'] },
        { name: 'draft', prefix: 'draft advisory', say: ['draft an advisory for the police report', 'make an advisory from the report', 'prepare a public message about the report', 'turn the officer report into an advisory', 'report se advisory banao', 'रिपोर्ट से एडवाइजरी बनाओ'] },
        { name: 'send', prefix: 'send advisory', say: ['send the advisory', 'publish it to drivers', 'notify the public now', 'go ahead and alert everyone', 'advisory bhej do', 'एडवाइजरी भेजो', 'लोगों को बता दो'] },
        { name: 'hold', prefix: 'hold', say: ["don't send it yet", 'hold the advisory', 'wait, do not publish', 'abhi mat bhejo', 'रुको अभी मत भेजो'] },
        { name: 'officer', prefix: 'send officer', say: ['send an officer there', 'dispatch police to the report', 'ask the constable to go and check', 'sipahi bhejo wahan', 'पुलिस भेजो'] },
        { name: 'green', prefix: 'turn light green', say: ['turn the light green for the ambulance', 'give the ambulance a green signal', 'signal green karo', 'हरी बत्ती कर दो'] },
        { name: 'dismiss', prefix: 'dismiss', say: ['dismiss this alert', 'ignore that report', 'acknowledge it', 'isko hatao'] },
        { name: 'show', prefix: 'show', say: ['show me Tulsi Marg on the map', 'where is Max Hospital', 'zoom to Dadri Road', 'Tulsi Marg dikhao', 'मैप पर दिखाओ'] },
        { name: 'q_status', say: ['what is happening right now', 'how is the traffic', 'give me a summary of the situation', 'is everything ok in the area', 'kya chal raha hai', 'traffic kaisa hai abhi', 'क्या हाल है', 'स्थिति बताओ'] },
        { name: 'q_reports', say: ['are there any reports', 'how many reports are open', 'what needs my attention', 'any complaints from the field', 'koi report aayi hai', 'कितनी रिपोर्ट आई हैं'] },
        { name: 'reopen', prefix: 'reopen', say: ['reopen the road', 'open Tulsi Marg again', 'lift the closure', 'the road can be opened now', 'road khol do', 'सड़क खोल दो'] },
        { name: 'extend', prefix: 'extend', say: ['keep it closed for 30 more minutes', 'extend the closure by an hour', 'aur aadha ghanta band rakho', 'closure badha do ek ghanta'] },
        { name: 'q_past', say: ['what happened earlier', 'tell me the last few incidents', 'has anything happened on Tulsi Marg before', 'pehle kya hua tha', 'पिछली घटनाएँ बताओ'] },
        { name: 'q_until', say: ['how long will it stay closed', 'when will the road open', 'kab tak band rahega', 'कब खुलेगा'] },
        { name: 'q_closures', say: ['which roads are closed', 'what incidents are going on', 'is any road blocked', 'kaun si sadak band hai', 'कौन सी सड़क बंद है'] },
        { name: 'q_field', say: ['which officers are on duty', 'where are the police', 'is any officer free', 'kitne police wale hain', 'पुलिस कहाँ है'] },
        { name: 'greet', say: ['hello', 'hi there', 'good morning', 'namaste', 'नमस्ते', 'hey saarthi'] },
        { name: 'thanks', say: ['thank you', 'thanks a lot', 'great job', 'shukriya', 'धन्यवाद', 'bahut badhiya'] },
        { name: 'who', say: ['who are you', 'what can you do', 'how do I use you', 'what commands can I give', 'tum kya kar sakte ho', 'तुम कौन हो'] },
      ],
      // answers to questions, from what is on screen right now
      answer: {
        q_status() {
          const t = sel => (($(sel) || {}).textContent || '').trim();
          const q = [...document.querySelectorAll('#c-queue > li:not(.empty)')], incs = (CON().incidents || []).filter(i => !i.done);
          return L(`At ${t('#c-clock').slice(0, 5)}: ${t('#c-veh')} vehicles on the roads, ${t('#c-queued')} standing still. ${q.length ? `${q.length} item${q.length > 1 ? 's need' : ' needs'} your attention, first: ${q[0].querySelector('b, h3, strong') ? q[0].querySelector('b, h3, strong').textContent.trim() : q[0].textContent.trim().slice(0, 60)}.` : 'Nothing needs your attention.'} ${incs.length ? `${incs.length} incident${incs.length > 1 ? 's' : ''} in force.` : 'No incidents in force.'}`,
            `${t('#c-clock').slice(0, 5)} बजे: सड़कों पर ${t('#c-veh')} गाड़ियाँ, ${t('#c-queued')} रुकी हुई। ${q.length ? `${q.length} चीज़ें आपका ध्यान चाहती हैं।` : 'अभी कुछ भी ध्यान देने लायक नहीं।'} ${incs.length ? `${incs.length} घटनाएँ चल रही हैं।` : 'कोई घटना नहीं चल रही।'}`);
        },
        q_reports() {
          const q = [...document.querySelectorAll('#c-queue > li:not(.empty)')].map(li => li.textContent.replace(/\s+/g, ' ').trim().replace(/(Show|Draft advisory|Send \w+|Dismiss|Acknowledge|Send officer).*$/, '').slice(0, 110));
          if (!q.length) return L('No reports or alerts waiting. Everything is handled.', 'कोई रिपोर्ट या अलर्ट बाकी नहीं है।');
          return L(`${q.length} waiting: ${q.slice(0, 3).join(' · ')}. Say “draft advisory for the report” or “send officer”.`, `${q.length} बाकी: ${q.slice(0, 3).join(' · ')}। “रिपोर्ट से एडवाइजरी बनाओ” या “पुलिस भेजो” बोलिए।`);
        },
        q_past() { return recentEvents(norm(lastSaid)); },
        q_until() { const inc = incidentFor(norm(lastSaid)); return inc && !inc.none ? untilText(inc) : notClosed(inc); },
        q_closures() {
          const incs = (CON().incidents || []).filter(i => !i.done);
          if (!incs.length) return L('No road is closed and no incident is in force right now.', 'अभी कोई सड़क बंद नहीं है और कोई घटना नहीं चल रही।');
          return L(`${incs.map(i => `${i.title} at ${i.where}${i.sent ? ' (advisory sent)' : ' (no advisory yet)'}`).join('; ')}.`, `${incs.map(i => `${i.where}: ${i.title}${i.sent ? ' (एडवाइज़री भेजी गई)' : ' (एडवाइज़री नहीं भेजी)'}`).join('; ')}।`);
        },
        q_field() {
          const seen = new Set(), offs = [...document.querySelectorAll('#c-field li')].map(li => li.textContent.replace(/\bShow\b/g, '').replace(/\s+/g, ' ').trim()).filter(x => x && !/^No traffic police/i.test(x) && !seen.has(x) && seen.add(x));
          if (!offs.length) return L('No traffic police officer is logged in for this area right now.', 'इस इलाके में अभी कोई ट्रैफ़िक पुलिस अफ़सर लॉग इन नहीं है।');
          return L(`${offs.length} officer${offs.length > 1 ? 's' : ''} on duty: ${offs.slice(0, 4).join('; ')}.`, `${offs.length} अफ़सर ड्यूटी पर: ${offs.slice(0, 4).join('; ')}।`);
        },
      greet: () => { const nm = /^(\S{1,2}\.|Const\.|SI|HC|ASI|Insp\.)$/.test(me.name.split(' ')[0]) ? me.name : me.name.split(' ')[0]; return L(`Hello ${nm}! What should I do? You can also ask me what is going on.`, `नमस्ते ${nm}! क्या करूँ? आप हालात भी पूछ सकते हैं।`); },
      thanks: () => L('You are welcome!', 'आपका स्वागत है!'),
      who: () => L(`I'm SAARTHI, your traffic assistant. Tell me what to do in your own words, in English or Hindi, for example: ${app.examples.slice(0, 3).map(x => '“' + x + '”').join(', ')}.`, `मैं SAARTHI हूँ, आपका ट्रैफ़िक सहायक। अपने शब्दों में बोलिए, जैसे: ${app.examples.slice(0, 3).map(x => '“' + x + '”').join(', ')}।`),
      },
      // the live situation, in short (for checking from the console)
      context() {
        const txt = (sel, n) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim().slice(0, n || 400) : ''; };
        const C = CON(), incs = (C && C.incidents || []).filter(i => !i.done).slice(0, 6);
        return [`Time ${txt('#c-clock', 20)}. ${txt('#c-veh', 10)} vehicles on the roads, ${txt('#c-queued', 10)} standing still.`,
          `Needs attention: ${[...document.querySelectorAll('#c-queue > li')].slice(0, 5).map(li => li.textContent.replace(/\s+/g, ' ').trim().slice(0, 140)).join(' | ') || 'nothing'}.`,
          `Incidents in force: ${incs.map(i => `${i.title} at ${i.where}${i.sent ? ' (advisory sent)' : ' (no advisory sent yet)'}`).join('; ') || 'none'}.`,
          `Field: ${txt('#c-field', 300) || 'no information'}.`,
          `Advisory draft open: ${$('#p-draft') && !$('#p-draft').hidden ? txt('#d-title', 120) : 'no'}.`].join('\n');
      },
      examples: ['Close Lt. Vijyant Thapar Marg near Tulsi Marg for 1 hour, waterlogging', 'Draft advisory for the report and close it for one hour', 'Send advisory', 'Crash on Dadri Road, all lanes', 'Ambulance to the hospital', 'Turn light green', 'Send officer', 'Satellite view'],
      handle(t) {
        if (!CON() || !CON().sim) return L('The map is still loading. Try again in a moment.', 'मैप अभी लोड हो रहा है। थोड़ी देर में फिर बोलिए।');
        const draftOpen = !$('#p-draft').hidden;
        const wantsClose = /(close|band|block|shut)|\d+\s*(min|hour|hr|ghant)/.test(t);
        if (/(send|publish|issue|bhej|jaari)/.test(t) && /(advisory|alert|message|it|isko|use|ye|do)\b/.test(t) && !/officer|police|marshal|constable|sipahi/.test(t) && !wantsClose) {
          if (!draftOpen) return L('There is no advisory draft open. Say “draft advisory” first.', 'कोई एडवाइज़री ड्राफ़्ट खुला नहीं है। पहले “ड्राफ़्ट एडवाइज़री” बोलिए।');
          const title = $('#d-title').value;
          $('#d-send').click();
          return L(`Advisory sent: “${title}”. Drivers within 500 metres and the police of the area get it now.`, `एडवाइज़री भेज दी गई: “${title}”। 500 मीटर के अंदर के ड्राइवर और इलाके की पुलिस को अभी मिल रही है।`);
        }
        if (/^(hold|dont send|do not send|mat bhej|abhi mat|ruk)/.test(t)) {
          if (!draftOpen) return L('There is no draft open.', 'कोई ड्राफ़्ट खुला नहीं है।');
          $('#d-hold').click(); return L('Held. Nothing was sent.', 'रोक दिया। कुछ नहीं भेजा गया।');
        }
        if (/draft|advisory (bana|likh)|make an advisory|prepare/.test(t)) {
          const b = queueBtn(/^Draft advisory$/);
          if (!b) return draftOpen ? L('The draft is already open: say “send advisory”.', 'ड्राफ़्ट पहले से खुला है: “एडवाइज़री भेजो” बोलिए।') : L('There is nothing waiting for an advisory.', 'एडवाइज़री के लिए कुछ बाकी नहीं है।');
          b.click();
          if (wantsClose) return closeChosen(t); // "draft advisory for the report and close it for one hour": all in one go
          return L('The report’s road is chosen in the road-closure form. Say how long, for example “close it for one hour”, and I will close it and send the advisory.', 'रिपोर्ट वाली सड़क फ़ॉर्म में चुन ली है। कितनी देर बोलिए, जैसे “एक घंटे के लिए बंद करो”, मैं बंद करके एडवाइज़री भेज दूँगा।');
        }
        if (/^(close|band|block|shut)\b/.test(t) && /\b(it|the road|road|this|isko|ise|ye|sadak|sarak)\b/.test(t) && !best(t, roadNames()) && !placeIn(t) && CON().state.pick && CON().state.pick.ids && CON().state.pick.ids.length && $('#f-new button[type="submit"]')) return closeChosen(t); // the road already chosen on the map
        if (/turn (the )?(light|signal)s? green|green (kar|karo|kardo)|light green|signal green/.test(t)) {
          const b = $('button[data-ask="green"]'); if (!b) return L('No ambulance is waiting for a light right now.', 'अभी कोई एम्बुलेंस सिग्नल पर इंतज़ार नहीं कर रही।');
          b.click(); return L('Light turned green for the ambulance.', 'एम्बुलेंस के लिए लाइट ग्रीन कर दी।');
        }
        if (/leave it|normal control|rehne do/.test(t)) { const b = $('button[data-ask="leave"]'); if (b) { b.click(); return L('Left on normal control.', 'सामान्य कंट्रोल पर छोड़ दिया।'); } }
        if (/(send|bhej).*(officer|police|marshal|constable|sipahi)|(officer|police|sipahi) bhej/.test(t)) {
          const b = $$('.cside button[data-q="police"], .cside button[data-a="police"]').find(x => x.offsetParent !== null);
          if (!b) return L('There is no report waiting for an officer.', 'किसी रिपोर्ट के लिए अफ़सर भेजना बाकी नहीं है।');
          b.click(); return L(`${b.textContent.trim()}: the task is on the officer’s phone.`, `${b.textContent.trim()}: काम अफ़सर के फ़ोन पर पहुँच गया।`);
        }
        if (/^(dismiss|ignore|acknowledge|ack|hatao)\b/.test(t)) { const b = queueBtn(/^(Dismiss|Acknowledge)$/); if (!b) return L('Nothing to dismiss.', 'हटाने को कुछ नहीं है।'); b.click(); return L('Done.', 'हो गया।'); }
        if (minutesIn(t) && /\b(extend|extended|badha|badhao|badhado|badha do|another|more|aur|additional|longer)\b/.test(t)) { const inc = incidentFor(t); if (inc && !inc.none) return extend(inc, minutesIn(t)); if (activeIncs().length) return notClosed(inc, 'extend'); }
        syncEvents();
        if (/\b(remove|clear|delete|erase|hatao|hata do|mitao|mita do|saaf)\b.*\b(mark|marks|marking|markings|demarcation|lines?|drawing|drawn|selection|selected|nishan|nishaan)\b|\b(mark|marking|demarcation|nishan|nishaan|lines?)\b.*\b(hatao|hata do|mitao|remove|clear)\b/.test(t)) {
          if (drawn()) return clearDrawn();
          const inc = incidentFor(t); if (inc && !inc.none) return reopen(inc);
          return L('There is nothing marked on the map right now.', 'अभी मैप पर कुछ निशान नहीं है।');
        }
        if (/^(re ?open|open|khol|lift|remove the closure|mark (it )?(as )?clear)|\b(reopen|re open|open (it )?again|open the (way|road)|khol do|kholo|khol de|khol dijiye|band hatao|chalu kar|chalu karo|lift the closure|remove the closure|rasta khol|raasta khol)\b/.test(t)) {
          const inc = incidentFor(t);
          if (inc && !inc.none) return reopen(inc);
          if (drawn()) return clearDrawn(); // marked on the map but never closed: take the marking away
          return notClosed(inc, 'reopen');
        }
        if (/\b(what happened|happened (before|earlier)|earlier (incidents?|events?)|previous (incidents?|events?)|past (incidents?|events?)|last (few |2 |3 |two |three )?(incidents?|events?)|recent (incidents?|events?)|history of|did (anything|something) happen|pehle kya hua|pichli (ghatna|ghatnaye|ghatnayein)|kya hua tha)\b/.test(t)) return recentEvents(t);
        if (/\b(how long|until when|till when|when will|kab tak|kab khul|kitni der)\b/.test(t)) { const inc = incidentFor(t); if (inc && !inc.none) return untilText(inc); if (inc) return notClosed(inc); }
        if (/ambulance|ambulence|emergency/.test(t)) return ambulance(t);
        if (/crash|accident|takkar|collision|ghatna/.test(t)) return crash(t);
        const asking = /^(which|what|whats|is|are|any|list|tell|kaun|kaunsi|kaun si|kya|koi|kitne|kitni)\b|\?$|\b(kaun|kaunsi|konsi) (si )?(sadak|sarak|road)/.test(t) && !/^(is|are)\b.*\b(please|kar|karo|kardo)\b/.test(t);
        if (asking && /(closed|closures?|blocked|band hai|band hain|incidents?)\b/.test(t)) { // a question about closures, not a command
          if (namesIn(t).some(n => n.s >= 0.6)) { const inc = incidentFor(t); return inc && !inc.none ? untilText(inc) : notClosed(inc || { none: namesIn(t)[0].name }); }
          return app.answer.q_closures();
        }
        if (/(close|band|block|shut|barricade|closure)/.test(t) || REASONS.some(([, re]) => re.test(t))) return closure(t);
        if (/show|dikhao|zoom|where is|kaha/.test(t)) {
          if (/report|flag/.test(t)) { const b = queueBtn(/^Show$/); if (b) { b.click(); return L('Showing it on the map.', 'मैप पर दिखा रहा हूँ।'); } }
          const r = roadIn(t); if (!r || r.ask) return L('Which road should I show?', 'कौन सी सड़क दिखाऊँ?');
          const Lk = r.sim.links[r.link], [x, y] = window.SAARTHI.lanePoint(Lk, 0, Lk.length / 2), R = CON().R;
          R.view.z = Math.max(R.view.z, 4); R.view.cx = x; R.view.cy = y; R.layout();
          return L(`Showing ${r.name}.`, `${r.name} दिखा रहा हूँ।`);
        }
        return null;
      },
    };
  }

  // ------------------------------------------------------------------ traffic police
  function policeApp() {
    const KIND = [['waterlogging', /water|paani|pani|flood|jal|baarish|barish/], ['crash', /crash|accident|takkar|collision/], ['tow', /tow|crane|breakdown/], ['backup', /backup|back up|help|madad|force|reinforce/], ['signal', /signal|traffic light|light (fault|not working|kharab|band)/], ['parking', /parking|parked|park/], ['info', /info|inform|message|batao|bata do|update/]];
    const KHI = { waterlogging: 'जलभराव', crash: 'एक्सीडेंट', tow: 'टो ट्रक', backup: 'बैकअप', signal: 'सिग्नल ख़राब', parking: 'ग़लत पार्किंग', info: 'सूचना' };
    const tab = n => $(`#o-tabs button[data-t="${n}"]`).click();
    return {
      hello: 'Hello officer! Say for example “report waterlogging on Lieutenant Vijyant Thapar Marg towards Tulsi Marg”, or “accept the task”. Hindi works too.',
      intents: [
        { name: 'report', prefix: 'report', say: ['report waterlogging on Tulsi Marg', 'there is a crash here', 'I need a tow truck', 'send backup', 'the signal is not working', 'cars are parked illegally here', 'yahan paani bhar gaya hai', 'yahan accident hua hai', 'यहाँ जलभराव है', 'सिग्नल खराब है'] },
        { name: 'accept', prefix: 'accept the task', say: ['accept the task', "ok I'll go", 'I am on my way', 'main ja raha hoon', 'मैं जा रहा हूँ'] },
        { name: 'arrived', prefix: 'reached', say: ['I have reached', 'I am at the spot', 'arrived at the location', 'pahunch gaya', 'मैं पहुँच गया'] },
        { name: 'cleared', prefix: 'road is clear', say: ['the road is clear now', 'traffic is moving again', 'cleared the blockage', 'rasta saaf hai', 'सड़क खुल गई'] },
        { name: 'decline', prefix: "can't", say: ["I can't take this task", 'I am busy', 'main nahi ja sakta', 'मैं नहीं जा सकता'] },
        { name: 'green', prefix: 'request green for', say: ['ask for a green on Tulsi Marg for five minutes', 'I need the signal green for the ambulance', 'request green signal', 'signal green karwao', 'हरी बत्ती चाहिए'] },
        { name: 'alerts', prefix: 'show alerts', say: ['show the alerts', 'any advisories', 'alerts dikhao'] },
        { name: 'q_task', say: ['what is my task', 'do I have any work', 'what should I do now', 'mera kaam kya hai', 'मेरा काम क्या है'] },
        { name: 'q_beat', say: ['where is my beat', 'where am I posted', 'meri duty kahan hai', 'मेरी ड्यूटी कहाँ है'] },
        { name: 'q_alerts', say: ['any news from the control room', 'are there any advisories', 'any road closed', 'control room se kya aaya', 'कोई एडवाइजरी है'] },
        { name: 'greet', say: ['hello', 'hi there', 'good morning', 'namaste', 'नमस्ते', 'hey saarthi'] },
        { name: 'thanks', say: ['thank you', 'thanks a lot', 'great job', 'shukriya', 'धन्यवाद', 'bahut badhiya'] },
        { name: 'who', say: ['who are you', 'what can you do', 'how do I use you', 'what commands can I give', 'tum kya kar sakte ho', 'तुम कौन हो'] },
      ],
      answer: {
        q_task() {
          tab('tasks');
          const sh = ($('#o-sheet') || {}).textContent || '', h = (($('#o-sheet h3') || {}).textContent || '').trim();
          if (/No task right now/i.test(sh)) return L('You have no task right now. You are on duty at your beat.', 'अभी आपके पास कोई काम नहीं है। आप अपनी बीट पर ड्यूटी पर हैं।');
          return L(`Your task: ${(h || sh).replace(/\s+/g, ' ').trim().slice(0, 160)}.`, `आपका काम: ${(h || sh).replace(/\s+/g, ' ').trim().slice(0, 160)}।`);
        },
        q_beat: () => L(`Your beat is ${(($('#o-beat') || {}).textContent || '').trim()}. Status: ${(($('#o-state') || {}).textContent || '').trim()}.`, `आपकी बीट: ${(($('#o-beat') || {}).textContent || '').trim()}। स्थिति: ${(($('#o-state') || {}).textContent || '').trim()}।`),
        q_alerts() {
          const cleared = new Set(HUB.history('advisory-clear').map(m => m.advId));
          const a = HUB.history('advisory').filter(m => m.area === me.area && !cleared.has(m.advId)).slice(-3);
          if (!a.length) return L('No advisories in force from the control room.', 'कंट्रोल रूम से अभी कोई एडवाइज़री नहीं है।');
          return L(`${a.length} in force: ${a.map(m => m.title).join('; ')}.`, `${a.length} एडवाइज़री: ${a.map(m => m.title).join('; ')}।`);
        },
      greet: () => { const nm = /^(\S{1,2}\.|Const\.|SI|HC|ASI|Insp\.)$/.test(me.name.split(' ')[0]) ? me.name : me.name.split(' ')[0]; return L(`Hello ${nm}! What should I do? You can also ask me what is going on.`, `नमस्ते ${nm}! क्या करूँ? आप हालात भी पूछ सकते हैं।`); },
      thanks: () => L('You are welcome!', 'आपका स्वागत है!'),
      who: () => L(`I'm SAARTHI, your traffic assistant. Tell me what to do in your own words, in English or Hindi, for example: ${app.examples.slice(0, 3).map(x => '“' + x + '”').join(', ')}.`, `मैं SAARTHI हूँ, आपका ट्रैफ़िक सहायक। अपने शब्दों में बोलिए, जैसे: ${app.examples.slice(0, 3).map(x => '“' + x + '”').join(', ')}।`),
      },
      context() {
        const txt = (sel, n) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim().slice(0, n || 400) : ''; };
        return [`Officer ${me.name}, beat: ${txt('#o-beat', 120)}. Status: ${txt('#o-state', 60)}.`,
          `On screen: ${txt('#o-sheet', 500)}.`].join('\n');
      },
      examples: ['Report waterlogging on Lt. Vijyant Thapar Marg towards Tulsi Marg', 'Accept the task', 'I have reached', 'Road is clear', 'Green for Tulsi Marg for 5 minutes', 'Show alerts'],
      handle(t, said) {
        if (/^(accept|i ll go|ill go|main jaata|main jaunga|main jata|le leta|ok i ll take|theek hai jaata)/.test(t) || /accept (the )?task/.test(t)) { tab('tasks'); const b = $('button[data-s="accepted"]'); if (!b) return L('There is no new task to accept.', 'कोई नया काम नहीं है।'); b.click(); return L('Task accepted. Riding there now.', 'काम स्वीकार किया। वहाँ जा रहे हैं।'); }
        if (/reached|arrived|i m there|im there|pahunch|on scene|at the spot/.test(t)) { tab('tasks'); const b = $('button[data-s="arrived"]'); if (!b) return L('There is no task on the way.', 'रास्ते में कोई काम नहीं है।'); b.click(); return L('Marked on scene.', 'मौके पर पहुँचना दर्ज हो गया।'); }
        if (/(road (is )?(clear|open)|cleared|clear ho|saaf|khul gaya|khul gayi|done)/.test(t)) { tab('tasks'); const b = $('button[data-s="cleared"]'); if (!b) return L('There is no task to clear.', 'कोई काम बाकी नहीं है।'); return ask('Tell the control room the road is clear and open?', 'कंट्रोल रूम को बताऊँ कि सड़क साफ़ और खुली है?', () => { $('button[data-s="cleared"]').click(); after(200, () => say(L('Reported: road open.', 'बता दिया: सड़क खुली है।'))); }); }
        if (/(cant|cannot|can t|nahi ja|busy)/.test(t)) { tab('tasks'); const b = $('button[data-s="declined"]'); if (b) { b.click(); return L('Told the control room you can’t take it.', 'कंट्रोल रूम को बता दिया कि आप नहीं जा सकते।'); } }
        if (/(green|signal).*(for|ke liye|chahiye|request)|request (a )?green/.test(t) && !/fault|kharab|not working/.test(t)) {
          tab('signal');
          const a = $('#s-a'); if (!a) return L('There is no traffic signal near you.', 'आपके पास कोई ट्रैफ़िक सिग्नल नहीं है।');
          const o = best(t, [...a.options].map(x => ({ name: x.textContent, v: x.value })), x => x.name, 0.5);
          if (o) setSel(a, o.v);
          const m = minutesIn(t); if (m) closest($('#s-m'), m);
          const sa = $('#s-a'), sm = $('#s-m'), ap = sa.options[sa.selectedIndex].textContent;
          return ask(`Ask the control room to hold green for ${ap} for ${sm.value} minutes?`, `कंट्रोल रूम से ${ap} के लिए ${sm.value} मिनट ग्रीन माँगूँ?`, () => { $('#s-send').click(); after(200, () => say(L('Request sent. You will hear back here.', 'अनुरोध भेज दिया। जवाब यहीं आएगा।'))); });
        }
        const kind = KIND.find(([, re]) => re.test(t));
        if (kind || /report|send|bhej|batao/.test(t)) {
          tab('report');
          const k = kind ? kind[0] : 'info';
          const kb = $(`button[data-k="${k}"]`); if (kb) kb.click();
          const sel = $('#r-road');
          if (sel) {
            const opts = [...sel.options].map(x => ({ name: x.textContent, v: x.value })), o = best(t, opts, x => x.name, 0.5);
            if (o) setSel(sel, o.v);
            else { // a road was named that is not near the officer: say so, do not report it on another road
              const named = namesIn(t).find(n => n.s >= 0.6 && !opts.some(x => x.name.includes(n.name)));
              if (named) return L(`${named.name} is not near you: a report goes from the roads around you (${[...new Set(opts.map(x => x.name.split(' → ')[0]))].slice(0, 4).join(', ')}).`, `${named.name} आपके पास नहीं है: रिपोर्ट आपके आसपास की सड़कों से जाती है।`);
            }
          }
          const note = (said.match(/\b(?:saying|note|that|ki)\b(.*)$/i) || [])[1];
          if (note && $('#r-note')) $('#r-note').value = note.trim();
          if (k === 'info' && !($('#r-note') || {}).value) { if ($('#r-note')) $('#r-note').value = said; }
          const s2 = $('#r-road'), road = s2 ? s2.options[s2.selectedIndex].textContent : 'your location', what = (kb ? kb.textContent : k).replace(/^\W+/, '').trim();
          return ask(`Send “${what}” on ${road} to the control room?`, `${road} पर “${KHI[k]}” की रिपोर्ट कंट्रोल रूम को भेजूँ?`, () => { $('#r-send').click(); after(200, () => say(L('Sent. It is in the control room’s Needs attention list now.', 'भेज दी। अब यह कंट्रोल रूम की सूची में है।'))); });
        }
        if (/alert/.test(t)) { tab('alerts'); return L('Showing the advisories.', 'एडवाइज़री दिखा रहा हूँ।'); }
        if (/task/.test(t)) { tab('tasks'); return L('Showing your tasks.', 'आपके काम दिखा रहा हूँ।'); }
        return null;
      },
    };
  }

  // ------------------------------------------------------------------ citizen
  function citizenApp() {
    const C = () => window.SAARTHI_CITIZEN;
    const tab = n => $(`#c-tabs button[data-t="${n}"]`).click();
    const KIND = [['waterlogging', /water|paani|pani|flood|jal/], ['crash', /crash|accident|takkar/], ['breakdown', /breakdown|broke down|kharab/], ['parking', /parking|parked/], ['jam', /jam|traffic|congestion|bheed|bhid/], ['signal', /signal|traffic light/], ['pothole', /pothole|gadda|gaddha/]];
    const KHI = { waterlogging: 'जलभराव', crash: 'एक्सीडेंट', breakdown: 'गाड़ी ख़राब', parking: 'ग़लत पार्किंग', jam: 'जाम', signal: 'सिग्नल ख़राब', pothole: 'गड्ढा' };
    return {
      hello: 'Hello! Tell me where to go, for example “take me to Tulsi Marg”. During the trip say “yes” to take a suggested route. Hindi works too.',
      intents: [
        { name: 'go', prefix: 'take me to', say: ['take me to Tulsi Marg', 'I want to go to DLF Mall', 'navigate to the hospital', 'drive me to Sector 18 metro', 'mujhe Tulsi Marg jana hai', 'DLF mall le chalo', 'मुझे तुलसी मार्ग जाना है'] },
        { name: 'start', prefix: 'start trip', say: ['start the trip', "let's go", 'begin driving', 'chalo shuru karo', 'यात्रा शुरू करो'] },
        { name: 'take', prefix: 'take the suggested route', say: ['take the suggested route', 'yes use the other way', 'go the way round', 'haan doosra raasta le lo', 'दूसरा रास्ता ले लो'] },
        { name: 'keep', prefix: 'keep my route', say: ['keep my route', 'no thanks, same road', 'stay on this road', 'nahi isi raaste se chalo', 'इसी रास्ते से चलो'] },
        { name: 'speed', prefix: 'faster', say: ['go faster', 'speed it up', 'make the demo quicker', 'tez chalao', 'जल्दी चलो'] },
        { name: 'end', prefix: 'end trip', say: ['end the trip', 'stop the trip', 'I have reached, stop', 'trip khatam karo', 'यात्रा खत्म करो'] },
        { name: 'report', prefix: 'report', say: ['report waterlogging here', 'there is a jam here', 'report an accident', 'there is a pothole', 'yahan jam hai', 'यहाँ गड्ढा है'] },
        { name: 'q_eta', say: ['how long will it take', 'when will I reach', 'how far is it', 'kitna time lagega', 'कितनी देर लगेगी'] },
        { name: 'q_route', say: ['which road am I on', 'what is my route', 'which way am I going', 'main kis road par hoon', 'मैं किस सड़क पर हूँ'] },
        { name: 'q_problems', say: ['is there any problem on my route', 'any alerts for me', 'is the road ahead clear', 'raaste mein koi dikkat hai', 'रास्ते में कोई दिक्कत है'] },
        { name: 'greet', say: ['hello', 'hi there', 'good morning', 'namaste', 'नमस्ते', 'hey saarthi'] },
        { name: 'thanks', say: ['thank you', 'thanks a lot', 'great job', 'shukriya', 'धन्यवाद', 'bahut badhiya'] },
        { name: 'who', say: ['who are you', 'what can you do', 'how do I use you', 'what commands can I give', 'tum kya kar sakte ho', 'तुम कौन हो'] },
      ],
      answer: {
        q_eta() {
          const c = C(), live = (($('.sheet .trip-live') || {}).textContent || '').replace(/\s+/g, ' ').trim();
          if (!c.trip.on) return c.trip.route ? L(`About ${(($('.sheet .nextroad b:last-of-type') || {}).textContent || '').trim() || 'a few minutes'} once you start. Say “start trip”.`, 'यात्रा शुरू करने पर पता चलेगा। “यात्रा शुरू करो” बोलिए।') : L('Tell me where to go first, for example “take me to Tulsi Marg”.', 'पहले बताइए कहाँ जाना है, जैसे “तुलसी मार्ग ले चलो”।');
          const m = live.match(/(\d+ min)\s*to arrive\s*([\d.]+ km)\s*left/);
          return m ? L(`${m[1]} to arrive, ${m[2]} left.`, `पहुँचने में ${m[1]}, ${m[2]} बाकी।`) : L(live, live);
        },
        q_route() {
          const n = (($('.sheet .nextroad') || {}).textContent || '').replace(/\s+/g, ' ').trim();
          return n ? L(`${n}.`, `${n}।`) : L('You are not on a trip yet.', 'आप अभी यात्रा पर नहीं हैं।');
        },
        q_problems() {
          const c = C(), advs = [...c.advs.values()].filter(a => !a.cleared && a.shown);
          if (c.trip.suggest) return L(`Yes: ${c.trip.suggest.adv ? c.trip.suggest.adv.msg.title : 'a problem ahead'}. Way round via ${c.trip.suggest.via.join(', ')}; say “take the suggested route”.`, `हाँ: आगे दिक्कत है। रास्ता: ${c.trip.suggest.via.join(', ')}। “दूसरा रास्ता ले लो” बोलिए।`);
          if (advs.length) return L(`Near you: ${advs.map(a => a.msg.title).join('; ')}. Your route does not use those roads.`, `आपके पास: ${advs.map(a => a.msg.title).join('; ')}। आपका रास्ता उन सड़कों से नहीं जाता।`);
          return L('No problems reported on or near your route.', 'आपके रास्ते पर कोई दिक्कत नहीं है।');
        },
      greet: () => { const nm = /^(\S{1,2}\.|Const\.|SI|HC|ASI|Insp\.)$/.test(me.name.split(' ')[0]) ? me.name : me.name.split(' ')[0]; return L(`Hello ${nm}! What should I do? You can also ask me what is going on.`, `नमस्ते ${nm}! क्या करूँ? आप हालात भी पूछ सकते हैं।`); },
      thanks: () => L('You are welcome!', 'आपका स्वागत है!'),
      who: () => L(`I'm SAARTHI, your traffic assistant. Tell me what to do in your own words, in English or Hindi, for example: ${app.examples.slice(0, 3).map(x => '“' + x + '”').join(', ')}.`, `मैं SAARTHI हूँ, आपका ट्रैफ़िक सहायक। अपने शब्दों में बोलिए, जैसे: ${app.examples.slice(0, 3).map(x => '“' + x + '”').join(', ')}।`),
      },
      context() {
        const txt = (sel, n) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim().slice(0, n || 400) : ''; };
        const c = C(), on = c && c.trip.on, advs = c ? [...c.advs.values()].filter(a => !a.cleared).map(a => a.msg.title) : [];
        return [on ? `On a trip: ${txt('.sheet .trip-live', 120)}. ${txt('.sheet .nextroad', 200)}.` : `Not on a trip. Planning: ${txt('.sheet', 300)}.`,
          `Suggested way round on offer: ${c && c.trip.suggest ? 'yes, via ' + c.trip.suggest.via.join(', ') : 'no'}.`,
          `Advisories near you: ${advs.join('; ') || 'none'}.`].join('\n');
      },
      examples: ['Take me to Tulsi Marg towards NE', 'Faster', 'Take the suggested route', 'Keep my route', 'Report waterlogging here', 'End trip'],
      handle(t, said) {
        const c = C(); if (!c) return L('The app is still loading.', 'ऐप अभी लोड हो रहा है।');
        const sug = c.trip.suggest, pushTake = $$('.push button').find(b => /Take suggested route/.test(b.textContent));
        if (/(take|le lo|lelo|use|follow|accept).*(suggest|way round|other (route|way)|new route|doosra|dusra)|^(yes|haan|han|ha|ok|okay|ji)\b/.test(t) && (sug || pushTake)) {
          (pushTake || $('#s-take')).click(); return L('Done: you are on the suggested route. The old way is shown in red.', 'हो गया: अब आप सुझाए गए रास्ते पर हैं। पुराना रास्ता लाल रंग में है।');
        }
        if (/(keep|stay on|same) (my )?(route|way)|no thanks|^(no|nahi|nahin)\b/.test(t) && (sug || pushTake)) {
          const b = $$('.push button').find(x => /Keep my route/.test(x.textContent)) || $('#s-no'); if (b) b.click(); return L('OK, keeping your route.', 'ठीक है, आपका रास्ता वही रहेगा।');
        }
        if (/end (the )?trip|stop (the )?trip|trip (band|khatam)|ruk jao|yatra (band|khatam)/.test(t)) { const b = $('#t-end'); if (!b) return L('You are not on a trip.', 'आप अभी यात्रा पर नहीं हैं।'); b.click(); return L('Trip ended.', 'यात्रा ख़त्म।'); }
        if (/(\d+)\s*(x|times|guna)|faster|fast|tez|tej|slow|dheere|dhire|normal speed/.test(t)) {
          if (!c.trip.on) return L('Start the trip first.', 'पहले यात्रा शुरू कीजिए।');
          const m = t.match(/(\d+)\s*(x|times|guna)/), v = m ? +m[1] : /fast|tez|tej/.test(t) ? (c.trip.mul >= 5 ? 10 : 5) : 1;
          const b = $(`.speed button[data-m="${[1, 5, 10].reduce((a, b2) => (Math.abs(b2 - v) < Math.abs(a - v) ? b2 : a))}"]`); if (b) b.click();
          return L(`Demo speed ${b ? b.dataset.m : v}×.`, `डेमो स्पीड ${b ? b.dataset.m : v} गुना।`);
        }
        const startTrip = () => { tab('trip'); const b = $('#t-go'); if (!b || b.disabled) return false; b.click(); return true; };
        if (/^(start|chalo|chalen|chaliye|shuru|lets go|let s go|go)\b|start (the )?trip|(trip|yatra|safar) (shuru|start)|shuru karo/.test(t) && !/\bto\b|\btak\b/.test(t)) {
          if (c.trip.on) return L('You are already on the trip.', 'आप पहले से यात्रा पर हैं।');
          if (!$('#t-go')) return L('Choose where to go first: say “take me to” and the place.', 'पहले बताइए कहाँ जाना है: “… ले चलो” बोलिए।');
          return startTrip() ? L('Trip started. I will tell you if there is a problem ahead.', 'यात्रा शुरू। आगे कोई दिक्कत हुई तो मैं बताऊँगा।') : L('There is no route from here to there.', 'यहाँ से वहाँ कोई रास्ता नहीं है।');
        }
        const kind = KIND.find(([, re]) => re.test(t));
        if (/report|complain|shikayat|batao/.test(t) && kind) {
          tab('report');
          const kb = $(`button[data-k="${kind[0]}"]`); if (kb) kb.click();
          const note = (said.match(/\b(?:saying|that|ki)\b(.*)$/i) || [])[1]; if (note && $('#r-note')) $('#r-note').value = note.trim();
          const what = kb ? kb.textContent.replace(/^\W+/, '').trim() : kind[0];
          return ask(`Report “${what}” where you are to traffic control?`, `आप जहाँ हैं वहाँ “${KHI[kind[0]]}” की रिपोर्ट ट्रैफ़िक कंट्रोल को भेजूँ?`, () => { $('#r-send').click(); after(200, () => say(L('Sent to traffic control. Thank you!', 'ट्रैफ़िक कंट्रोल को भेज दी। धन्यवाद!'))); });
        }
        if (/(take me|go|navigate|drive|route|jaana|jana|le chalo|chalo|pahuncha|to)\b/.test(t)) {
          if (c.trip.on) return L('You are on a trip. Say “end trip” first to choose another place.', 'आप यात्रा पर हैं। दूसरी जगह चुनने के लिए पहले “यात्रा ख़त्म” बोलिए।');
          tab('trip');
          const d = $('#t-d'), opts = [...d.options].map(o => ({ name: o.textContent, v: o.value }));
          const fromPart = (t.match(/\bfrom\b(.*?)(\bto\b|$)/) || [])[1], toPart = fromPart ? t.replace(/\bfrom\b.*?(\bto\b|$)/, ' ') : t;
          let o = best(toPart, opts, x => x.name, 0.5), via = '';
          const pl = placeIn(toPart);
          if (pl && (!o || score(toPart, pl.name).s > score(toPart, o.name).s)) { // a mall, a sector, a market: go to the nearest place on the map
            const ds = (c.dests || []).filter(x => x.xy && x.group !== 'Leaving the area' && opts.some(q => q.v === x.key));
            const near = ds.sort((p, q) => Math.hypot(p.xy[0] - pl.x, p.xy[1] - pl.y) - Math.hypot(q.xy[0] - pl.x, q.xy[1] - pl.y))[0];
            if (near) { o = { name: near.name, v: near.key }; via = pl.name; }
          }
          if (!o) return L('Where to? Say the road or place, for example “take me to Tulsi Marg”.', 'कहाँ जाना है? सड़क या जगह बोलिए, जैसे “तुलसी मार्ग ले चलो”।');
          if (fromPart) {
            const fsel = $('#t-o'), fo = best(fromPart, [...fsel.options].filter(x => x.value !== 'here').map(x => ({ name: x.textContent, v: x.value })), x => x.name, 0.5);
            if (fo) setSel(fsel, fo.v);
          }
          setSel($('#t-d'), o.v);
          const info = (($('.sheet .nextroad') || {}).textContent || '').replace(/\s+/g, ' ').trim();
          // "take me to …" means go: the trip starts straight away (no second command needed)
          if (/take me|le chalo|navigate|drive|chalo|pahuncha|jaana|jana/.test(t) && startTrip()) return L(`Going to ${via ? `${via} (nearest point on the map: ${o.name})` : o.name}. ${info} I will tell you if there is a problem ahead.`, `${o.name} चल रहे हैं। ${info} आगे कोई दिक्कत हुई तो मैं बताऊँगा।`);
          return L(`Route to ${o.name} is ready: ${info}. Say “start trip” to go.`, `${o.name} का रास्ता तैयार है: ${info}। चलने के लिए “यात्रा शुरू करो” बोलिए।`);
        }
        if (/alert/.test(t)) { tab('alerts'); return L('Showing your alerts.', 'आपके अलर्ट दिखा रहा हूँ।'); }
        return null;
      },
    };
  }

  // ------------------------------------------------------------------ the names on this map
  // Roads (their map names, Hindi names from OpenStreetMap, and common short forms), and places: sectors, malls,
  // markets, colleges, hospitals, metro… (js/networks/<area>-places.js, made by tools/places.js). Half the roads in
  // Film City have no name of their own, so they are found by the place they are next to.
  const mapSim = () => (window.SAARTHI_CONSOLE && window.SAARTHI_CONSOLE.sim) || (window.SAARTHI_CITIZEN && window.SAARTHI_CITIZEN.FM.sim) || (window.SAARTHI_POLICE && window.SAARTHI_POLICE.sim);
  const GENERIC_ROAD = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential)( link)? road|→/i;
  const plainRoad = n => n.replace(/ \((N|S|E|W|NE|NW|SE|SW)\)$/, '');
  // what people call things here, if the map has the thing (short forms, the mall inside a cinema's name…)
  const SAY_ROAD = { 'Dadri Road': ['Dodgery Road', 'Dadari Road', 'Dodri Road', 'Dadry Road'], 'Dadri Main Road': ['Dodgery Main Road', 'Dadari Main Road'], 'DND Flyway': ['DND', 'DND flyover', 'Delhi Noida Direct'], 'Noida-Greater Noida Expressway': ['expressway', 'Greater Noida expressway', 'Noida expressway'], 'Noida Film City Flyover': ['Film City flyover', 'Film City'], 'Rajnigandha Underpass': ['Rajnigandha chowk', 'Rajnigandha'], 'Delhi - Meerut Expressway': ['Meerut expressway', 'DME'], 'National Highway 24 Bypass Flyover': ['NH 24', 'NH24', 'national highway 24'], 'National Highway 9 Bypass': ['NH 9 bypass'], 'Mahamaya Flyover': ['Mahamaya'], 'Inner Circle': ['CP inner circle', 'inner circle'], 'Outer Circle': ['CP outer circle'] };
  const SAY_PLACE = { 'PVR Mall of India': ['DLF Mall', 'DLF Mall of India', 'Mall of India'], 'BIG Cinemas TGIP': ['GIP Mall', 'Great India Place', 'GIP'], 'Noida Sector 18': ['Sector 18 metro'], 'Rajiv Chowk': ['Rajiv Chowk metro', 'CP metro'] };
  let mapCache = null;
  function mapNames() {
    const sim = mapSim();
    if (!sim) return { roads: [], places: [], names: [] };
    if (mapCache && mapCache.sim === sim) return mapCache;
    const P = (window.SAARTHI_PLACES || {})[me.area] || { places: [], hi: {} };
    const roads = new Map();
    for (const Lk of sim.linkList) if (Lk.name && !GENERIC_ROAD.test(Lk.name) && (!Lk.kind || Lk.kind === 'road')) {
      const n = plainRoad(Lk.name);
      if (!roads.has(n)) roads.set(n, { name: n, links: [], alt: [P.hi[n], ...(SAY_ROAD[n] || [])].filter(Boolean) });
      roads.get(n).links.push(Lk);
    }
    const places = [], seen = new Set();
    const addPlace = (name, x, y, kind, alt) => { if (!name || seen.has(name.toLowerCase())) return; seen.add(name.toLowerCase()); places.push({ name, x, y, kind, alt: (alt || []).filter(Boolean) }); };
    for (const l of sim.net.labels || []) if (l.text && !l.offmap) addPlace(l.text, l.x, l.y, l.kind, SAY_PLACE[l.text]);
    for (const p of P.places) addPlace(p.name, p.x, p.y, p.kind, [p.hi, ...(SAY_PLACE[p.name] || [])]);
    const every = [...roads.keys(), ...places.map(p => p.name)];
    for (const [ph, nm] of Object.entries(mem.learned[areaNow()] || {})) { // a taught name, unless it is also part of another name ("dadri" in Dadri Road)
      const it = roads.get(nm) || places.find(p => p.name === nm);
      if (it && !every.some(x => x !== nm && norm(x).includes(ph))) it.alt = [...(it.alt || []), ph];
    }
    mapCache = { sim, roads: [...roads.values()], places, names: [...roads.keys(), ...places.map(p => p.name)] };
    return mapCache;
  }
  const vocab = () => mapNames().names;
  // the nearest road to a place (a named one if there is one close by)
  function roadNear(x, y, among) {
    const sim = mapSim(); let bestL = null, bd = Infinity, named = null, nd = Infinity;
    for (const Lk of among || sim.linkList) {
      if (Lk.kind && Lk.kind !== 'road') continue;
      let d = Infinity; for (const [px, py] of Lk.pts) d = Math.min(d, Math.hypot(px - x, py - y));
      if (d < bd) { bd = d; bestL = Lk; }
      if (Lk.name && !GENERIC_ROAD.test(Lk.name) && d < nd) { nd = d; named = Lk; }
    }
    return named && nd < bd + 120 ? named : bestL; // a named road within 120 m of the nearest is what people mean
  }
  const placeIn = t => best(t, mapNames().places, x => x.name, 0.6);
  // the map names in what was heard (at most two: a road and the one it is near)
  function namesIn(t) {
    const M = mapNames(), v = [...M.roads, ...M.places], out = [];
    const a = best(t, v); if (!a) return out;
    out.push({ name: a.name, s: score(t, a.name).s });
    const b = best(t, v.filter(x => x !== a && !x.name.includes(a.name) && !a.name.includes(x.name)));
    if (b) out.push({ name: b.name, s: score(t, b.name).s });
    return out;
  }
  // what was heard, with a misheard road or place name written as the map's name: the shortest run of words that
  // sounds like the whole name ("Maharaja Ghras and Marg" → "Maharaja Agrasen Marg"). English text only.
  function fixNames(t) {
    if (/[ऀ-ॿ]/.test(t)) return t;
    const M = mapNames(), ws = t.split(' '), taken = ws.map(() => false), edits = [];
    const free = (a, b) => taken.slice(a, b).every(x => !x);
    // every map name some of whose words were heard, longest and best-heard first
    const cands = [...M.roads, ...M.places].map(x => ({ name: x.name, r: score(t, x.name) })).filter(c => c.r.hit && c.r.s >= 0.3)
      .sort((a, b) => (b.r.s >= 0.99) - (a.r.s >= 0.99) || tokens(b.name).length - tokens(a.name).length || b.r.s - a.r.s);
    for (const { name, r } of cands) {
      const nameToks = tokens(name), nameWords = new Set(norm(name).split(' '));
      let at = null; // the shortest run of words that holds what was heard of the name
      for (let len = 1; len <= ws.length && !at; len++)
        for (let i = 0; i + len <= ws.length; i++) if (free(i, i + len) && (score(ws.slice(i, i + len).join(' '), name).hit || 0) >= r.hit) { at = [i, i + len]; break; }
      if (!at) continue;
      // a name with one word of its own must be heard nearly exactly ("marked" is not Atta Market, "Tulsi" is Tulsi Marg)
      const own = nameToks.filter(x => !GENERIC.has(x));
      if (own.length === 1 && !ws.slice(at[0], at[1]).some(w => ALIAS(norm(w)) === own[0])) continue;
      // take in a short word of the name that the scoring skips ("Mark" for Marg, "Road")
      const part = w => { const k = ALIAS(norm(w)); return k.length >= 2 && nameToks.some(x => x.length >= 2 && same(k, x)); };
      while (at[1] < ws.length && !taken[at[1]] && part(ws[at[1]])) at[1]++;
      while (at[0] > 0 && !taken[at[0] - 1] && part(ws[at[0] - 1])) at[0]--;
      if (r.s < 0.99) {
        // part of the name heard: only when the words run on to the name's last word ("Maharaja Ghras and Marg")
        const last = nameToks[nameToks.length - 1], first = nameToks.find(x => !GENERIC.has(x));
        if (!first || !same(ALIAS(norm(ws[at[0]])), first)) continue; // and it must start with the name's first word
        let j = at[1], ok = false;
        for (; j < Math.min(ws.length, at[1] + 3) && !taken[j]; j++) { const k = ALIAS(norm(ws[j])); if (k && same(k, last)) { ok = true; break; } }
        if (!ok || at[1] - at[0] < 1) continue;
        at[1] = j + 1;
      }
      for (let i = at[0]; i < at[1]; i++) taken[i] = true;
      if (ws.slice(at[0], at[1]).every(w => nameWords.has(norm(w)))) continue; // said right already ("DLF Mall")
      edits.push([at[0], at[1], name + ((ws[at[1] - 1].match(/[.,!?;:]+$/) || [''])[0])]);
    }
    for (const [a, b, s] of edits.sort((x, y) => y[0] - x[0])) ws.splice(a, b - a, s);
    return ws.join(' ');
  }
  // ------------------------------------------------------------------ the brain (offline AI, js/brain-worker.js)
  let haveBrain = false;
  fetch('models/Xenova/multilingual-e5-small/config.json', { method: 'HEAD' }).then(r => { haveBrain = r.ok; if (haveBrain && !panel.hidden) brainInit(); }).catch(() => {});
  // Questions are answered from the live situation (app.answer), instantly and correctly.
  const BRAIN_SURE = 0.86; // how close (cosine) a sentence must be to an action's examples to count as that action
  const brain = { w: null, id: 0, jobs: new Map(), embed: false, ex: null, exReady: null };
  function brainInit() {
    if (brain.w || !haveBrain) return;
    try {
      brain.w = new Worker('js/brain-worker.js', { type: 'module' });
      brain.w.onmessage = e => {
        const m = e.data, j = brain.jobs.get(m.id);
        if (m.type === 'ready') { brain[m.what] = true; if (m.what === 'embed') exemplars(); return; }
        if (m.type === 'error') { console.warn('brain:', m.error); status(''); return; }
        if (j) { brain.jobs.delete(m.id); j.res(m); }
      };
      brain.w.onerror = err => { console.warn('brain worker:', err.message); haveBrain = false; for (const j of brain.jobs.values()) j.res({ error: 'worker' }); brain.jobs.clear(); };
      brain.w.postMessage({ type: 'load' });
    } catch (err) { haveBrain = false; }
  }
  const brainCall = msg => new Promise(res => { const id = ++brain.id; brain.jobs.set(id, { res }); brain.w.postMessage({ ...msg, id }); });
  // the example sentences of every action, as meaning vectors (once)
  function exemplars() {
    if (brain.exFor !== areaNow()) { brain.exFor = areaNow(); brain.exReady = null; } // another area: its own names
    if (!brain.exReady) brain.exReady = (async () => {
      const list = app.intents.flatMap(i => i.say.map(s => ({ intent: i.name, s }))).concat(mapExamples());
      const m = await brainCall({ type: 'embed', texts: list.map(x => x.s) });
      if (!m.vectors) throw new Error(m.error || 'no vectors');
      list.forEach((x, k) => { x.v = m.vectors[k]; });
      brain.ex = list;
      return list;
    })().catch(err => { brain.exReady = null; throw err; });
    return brain.exReady;
  }
  // sentences for each action made with this area's own names, so the meaning model knows how commands on this map
  // sound ("Mahamaya Flyover band karo", "take me to Rajiv Chowk")
  const NAME_TEMPL = {
    close: ['close {r} for one hour', '{r} band karo', 'block {r} because of waterlogging'], crash: ['accident on {r}', '{r} par takkar hui hai'],
    show: ['show {p} on the map', '{r} dikhao'], ambulance: ['send an ambulance to {h}'], reopen: ['reopen {r}', '{r} khol do'],
    extend: ['keep {r} closed for 30 more minutes'], go: ['take me to {p}', 'mujhe {p} jana hai', 'navigate to {r}'],
    report: ['report waterlogging on {r}', '{r} par jam hai'], green: ['green for {r} for five minutes'],
  };
  function mapExamples() {
    const M = mapNames(); if (!M.roads.length) return [];
    const roads = M.roads.slice().sort((a, b) => b.links.length - a.links.length).slice(0, 6).map(x => x.name);
    const places = M.places.slice(0, 6).map(x => x.name), hosp = M.places.filter(x => /hospital|medical|clinic/i.test(x.name)).map(x => x.name);
    const out = [];
    for (const i of app.intents) (NAME_TEMPL[i.name] || []).forEach((tp, k) => {
      const pool = /\{h\}/.test(tp) ? hosp : /\{p\}/.test(tp) ? places : roads;
      for (let j = 0; j < Math.min(3, pool.length); j++) out.push({ intent: i.name, s: tp.replace(/\{[rph]\}/, pool[(k * 3 + j) % pool.length]) });
    });
    return out;
  }
  // which action a sentence means: the closest example sentences (best and second-best action, cosine)
  async function understand(said) {
    if (!brain.w || !brain.embed) return null;
    const ex = await exemplars();
    const m = await brainCall({ type: 'embed', texts: [said] });
    if (!m.vectors) return null;
    const v = m.vectors[0], bestBy = {};
    for (const x of ex) { let d = 0; for (let i = 0; i < v.length; i++) d += v[i] * x.v[i]; if (!(bestBy[x.intent] >= d)) bestBy[x.intent] = d; }
    const ranked = Object.entries(bestBy).sort((a, b) => b[1] - a[1]);
    return { intent: ranked[0][0], score: ranked[0][1], second: ranked[1] ? ranked[1][1] : 0 };
  }
  const app = me.role === 'controller' ? controllerApp() : me.role === 'police' ? policeApp() : citizenApp();
  panel.querySelector('.assist-ex').innerHTML = `<span>Try:</span>${app.examples.map(x => `<button>${esc(x)}</button>`).join('')}`;

  // the round bubble at the bottom right (opens the panel above it), and Ctrl + M to talk
  function mount() {
    document.body.appendChild(panel);
    setLang(lang);
    const b = document.createElement('button');
    b.className = 'assist-fab'; b.title = 'AI assistant: give instructions by voice (Ctrl + M)'; b.setAttribute('aria-label', b.title);
    b.innerHTML = '<svg class="i-mic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg><svg class="i-x" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    b.addEventListener('click', () => { if (panel.hidden) { open(true); listen(); } else panel.querySelector('[data-close]').click(); });
    new MutationObserver(() => b.classList.toggle('open', !panel.hidden)).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    document.body.appendChild(b);
  }
  // The citizen's phone: every notification is read aloud as it pops up (ElevenLabs when set up), so a driver need
  // not look at the screen. A suggested way round also opens the assistant and takes a spoken yes / no.
  let notices = Promise.resolve();
  if (me.role === 'citizen') new MutationObserver(() => {
    for (const card of $$('.push:not(.out)')) {
      if (card.dataset.spoken) continue;
      card.dataset.spoken = '1';
      const body = (card.querySelector('p') || {}).textContent || '', title = (card.querySelector('b') || {}).textContent || 'Notice';
      if (!/Take suggested route/.test(card.textContent)) { notices = notices.then(() => speakOnly(`${title}. ${body.replace(/\.?\s*\n+\s*/g, '. ')}`)); continue; }
      suggestAloud(title, body);
    }
  }).observe(document.body, { childList: true, subtree: true });
  function suggestAloud(title, body) {
    const rest = body.split('\n').slice(1, 3).join(' ');
    HI = HI || lang === 'hi-IN';
    if (panel.hidden) open(true); // hands-free: the assistant listens for the answer
    const text = L(`${title}. ${rest} Say “yes” to take the way round, or “no” to keep your route.`, `आगे रास्ते पर रुकावट: ${title}। ${rest} दूसरा रास्ता लेने के लिए “हाँ”, अपना रास्ता रखने के लिए “नहीं” बोलिए।`);
    line('bot', text);
    pending = { run: () => { const b = $$('.push button').find(x => /Take suggested route/.test(x.textContent)) || $('#s-take'); if (b) b.click(); say(L('Done: you are on the suggested route.', 'हो गया: अब आप सुझाए गए रास्ते पर हैं।')); } };
    notices = notices.then(() => speakOnly(text)).then(() => { if ((SR || haveModel) && !listening && !recSession) listen(); }); // listen once it has been read out
  }
  document.addEventListener('keydown', e => { if (e.ctrlKey && (e.key === 'm' || e.key === 'M')) { e.preventDefault(); open(true); listen(); } });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(mount, 0)); else setTimeout(mount, 0);
  window.SAARTHI_ASSIST = { handle, open, norm, score, tokens, understand, fixNames, namesIn, brain, cloud, speakOnly, deepgram, mem, mapExamples, heard: t => heardText(t), context: () => app.context() }; // for checking from the console
})();
