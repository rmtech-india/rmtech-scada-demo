/* RMTECH Extrusion SCADA Demo — V4
 * Browser-side SIMULATION only. No PLC / MQTT / database / server connection of any kind.
 * Architecture: CFG (configuration) → S (single simulation state) → alarm engine → UI renderers.
 */
(() => {
'use strict';

/* ───────────── helpers ───────────── */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const fmt = (n, d = 1) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const pad = n => String(n).padStart(2, '0');
const hms = d => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const dstr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const dur = s => { s = Math.round(s); return `${Math.floor(s / 3600)}h ${pad(Math.floor(s % 3600 / 60))}m`; };

/* ───────────── configuration (all demo values are configurable here) ───────────── */
const CFG = {
  line: { id: 'L01', name: 'Extrusion Line 01' },
  product: { name: 'PE pipe Ø20 mm SDR11 (demo product)', kgPerM: 0.116, markPitchM: 1.0 },
  sp: { lineSpeed: 42, cutLength: 6, coilLength: 200, shiftTargetM: 15000,
        zones: [170, 185, 195, 200, 205], die: 205, vacuum: -0.72, vacWater: 19, sprayWater: 22 },
  limits: { speed: [10, 60], cut: [3, 12], coil: [50, 1000] },
  thr: { zoneHH: 225, dieHi: 218, vacLow: -0.55, waterHi: 30, ovl: 95, mismatch: 0.03, sync: 0.03, cutTimeout: 5, tiltDelay: 2 },
  shifts: [{ id: 'A', name: 'Shift A', from: 6, to: 14 }, { id: 'B', name: 'Shift B', from: 14, to: 22 }, { id: 'C', name: 'Shift C', from: 22, to: 6 }],
  warmupSec: 2400, autoFirstSec: 45
};
const SIM_NOTE = 'SIMULATED DATA';

/* Process stations — the mandatory left→right order. Add/remove entries here for other line layouts. */
const MACH = [
  { id: 'ext',    name: 'MAIN EXTRUDER',   w: 420 },
  { id: 'coex',   name: 'CO-EXTRUDER',     w: 300 },
  { id: 'die',    name: 'DIE HEAD',        w: 300 },
  { id: 'vac',    name: 'VACUUM TANK',     w: 360 },
  { id: 'spray',  name: 'SPRAY TANK',      w: 340 },
  { id: 'laser',  name: 'LASER PRINTER',   w: 280 },
  { id: 'haul',   name: 'HAUL-OFF',        w: 300 },
  { id: 'track',  name: 'CATERPILLAR TRACK', w: 320 },
  { id: 'cutter', name: 'CUTTER',          w: 280 },
  { id: 'tilt',   name: 'TILTING UNIT',    w: 360 },
  { id: 'coiler', name: 'COILER',          w: 340 }
];
const MBY = Object.fromEntries(MACH.map((m, i) => { m.seq = i + 1; m.x = 0; return [m.id, m]; }));
{ let x = 0; MACH.forEach(m => { m.x = x; x += m.w; }); }
const TRACK_W = MACH.reduce((a, m) => a + m.w, 0) + 40;
const SYS = { id: 'sys', name: 'SYSTEM' };
const mname = id => (MBY[id] || SYS).name;

/* ───────────── simulation state (single source of truth) ───────────── */
const SCEN = [ /* demo fault generator: physical disturbances; alarms are derived from thresholds */
  { k: 'extTemp',    label: 'Main Extruder zone 4 over-temperature', def: 'EXT_TEMP_HI', dur: 45, w: 1 },
  { k: 'coexLoad',   label: 'Co-Extruder motor overload',            def: 'COEX_OVL',    dur: 40, w: 1 },
  { k: 'dieTemp',    label: 'Die head temperature rise',             def: 'DIE_TEMP_HI', dur: 45, w: 3 },
  { k: 'vacLoss',    label: 'Vacuum pressure loss',                  def: 'VAC_LOW',     dur: 40, w: 3 },
  { k: 'water',      label: 'Cooling water temperature rise',        def: 'WATER_HI',    dur: 60, w: 3 },
  { k: 'printerComm',label: 'Laser printer communication loss',      def: 'LASER_COMM',  dur: 35, w: 3 },
  { k: 'haulSlip',   label: 'Haul-Off speed mismatch (slip)',        def: 'HAUL_MISMATCH', dur: 35, w: 3 },
  { k: 'trackSlip',  label: 'Caterpillar Track synchronization loss',def: 'TRACK_SYNC',  dur: 40, w: 1 },
  { k: 'cutterStuck',label: 'Cutter cycle jam / timeout',            def: 'CUT_TIMEOUT', dur: 55, w: 1 },
  { k: 'tiltBlock',  label: 'Tilting Unit not ready',                def: 'TILT_NR',     dur: 50, w: 3 },
  { k: 'coilerLoad', label: 'Coiler motor overload',                 def: 'COILER_OVL',  dur: 40, w: 1 }
];
let S = null;      // simulation state
let AUTO = true;   // auto demo events

function currentShift(d = new Date()) {
  const h = d.getHours();
  return CFG.shifts.find(s => s.from < s.to ? (h >= s.from && h < s.to) : (h >= s.from || h < s.to));
}
const zeroRec = () => ({ m: 0, kg: 0, cuts: 0, tilted: 0, coils: 0, kWh: 0, runS: 0, totS: 0, alarms: 0, illus: false });

function newState(sp) {
  const base = JSON.parse(JSON.stringify(sp || CFG.sp));
  const dist = {}; SCEN.forEach(s => dist[s.k] = { t: 0, lvl: 0 });
  const util = {}, eK = { aux: 0 }, pw = { aux: 0 };
  MACH.forEach(m => { util[m.id] = { run: 0, warn: 0, fault: 0, stop: 0 }; eK[m.id] = 0; pw[m.id] = 0; });
  const cs = currentShift();
  return {
    mode: 'running', t: 0, warm: false, sp: base, dist,
    v: { ref: 0, haul: 0, track: 0, mainRpm: 0, coexRpm: 0, mainLoad: 0, mainA: 0, coexLoad: 0, coexA: 0, coexTemp: 190,
         zones: base.zones.slice(), heater: [.35, .35, .35, .35, .35], die: base.die, dieDuty: .4, melt: base.die + 4, meltP: 0,
         vac: 0, vacWater: base.vacWater, spray: base.sprayWater, sprayFlow: 0,
         haulRpm: 0, haulLoad: 0, trackRpm: 0, trackLoad: 0, coilRpm: 0, coilLoad: 0, coilD: .4,
         V: 415, pf: .95, P: 0, I: [0, 0, 0] },
    printer: { comm: 'ONLINE', printing: false, marks: 0 },
    cut: { acc: 0, phase: 'idle', p: 0, dur: 0, last: 1.8, count: 0, stuck: 0, counted: false },
    tilt: { state: 'idle', p: 0, ready: true, queue: 0, count: 0, nrT: 0 },
    coil: { len: 0, done: 0, change: 0 },
    batch: 1, curShift: cs.id,
    shifts: { A: zeroRec(), B: zeroRec(), C: zeroRec() },
    util, eK, pw,
    hourly: Array(12).fill(0), hourKey: new Date().getHours(),
    h10: [], h2: [], acc10: 0, acc2: 0, m10: 0, e10: 0,
    autoT: CFG.autoFirstSec, targetHit: false
  };
}
const rec = () => S.shifts[S.curShift];
const dayTotal = k => CFG.shifts.reduce((a, s) => a + S.shifts[s.id][k], 0);

/* ───────────── alarm engine ───────────── */
const A = { open: [], hist: [], seq: 1, ver: 0, timers: {}, mute: false };
const ALARMS = [ /* id, machine, severity, text, condition(S), value text, raise-delay (s) */
  { id: 'EXT_TEMP_HI', m: 'ext',    sev: 'critical', text: 'Main Extruder High Temperature',          d: 3, c: () => Math.max(...S.v.zones) >= CFG.thr.zoneHH, val: () => `Zone 4 = ${fmt(S.v.zones[3], 0)} °C (limit ${CFG.thr.zoneHH})` },
  { id: 'COEX_OVL',    m: 'coex',   sev: 'critical', text: 'Co-Extruder Motor Overload',              d: 3, c: () => S.v.coexLoad >= CFG.thr.ovl, val: () => `Load = ${fmt(S.v.coexLoad, 0)} % (limit ${CFG.thr.ovl})` },
  { id: 'DIE_TEMP_HI', m: 'die',    sev: 'warning',  text: 'Die Temperature High',                    d: 3, c: () => S.v.die >= CFG.thr.dieHi, val: () => `Die = ${fmt(S.v.die, 0)} °C (limit ${CFG.thr.dieHi})` },
  { id: 'VAC_LOW',     m: 'vac',    sev: 'warning',  text: 'Vacuum Pressure Low',                     d: 3, c: () => S.mode === 'running' && S.v.vac > CFG.thr.vacLow, val: () => `Vacuum = ${fmt(S.v.vac, 2)} bar (min ${CFG.thr.vacLow})` },
  { id: 'WATER_HI',    m: 'spray',  sev: 'warning',  text: 'Cooling Water Temperature High',          d: 3, c: () => S.v.spray >= CFG.thr.waterHi, val: () => `Water = ${fmt(S.v.spray, 1)} °C (limit ${CFG.thr.waterHi})` },
  { id: 'LASER_COMM',  m: 'laser',  sev: 'warning',  text: 'Laser Printer Communication Warning',     d: 2, c: () => S.printer.comm === 'LOST', val: () => 'Printer link not responding' },
  { id: 'HAUL_MISMATCH', m: 'haul', sev: 'warning',  text: 'Haul-Off Speed Mismatch',                 d: 3, c: () => S.v.ref > 5 && Math.abs(S.v.haul - S.v.ref) / S.v.ref > CFG.thr.mismatch, val: () => `Actual ${fmt(S.v.haul, 1)} vs ref ${fmt(S.v.ref, 1)} m/min` },
  { id: 'TRACK_SYNC',  m: 'track',  sev: 'critical', text: 'Caterpillar Track Synchronization Error', d: 3, c: () => S.v.haul > 5 && Math.abs(S.v.track - S.v.haul) / S.v.haul > CFG.thr.sync, val: () => `Track ${fmt(S.v.track, 1)} vs Haul-Off ${fmt(S.v.haul, 1)} m/min` },
  { id: 'CUT_TIMEOUT', m: 'cutter', sev: 'critical', text: 'Cutter Cycle Timeout',                    d: 0, c: () => S.cut.stuck > CFG.thr.cutTimeout, val: () => `Cycle exceeded ${CFG.thr.cutTimeout} s` },
  { id: 'TILT_NR',     m: 'tilt',   sev: 'warning',  text: 'Tilting Unit Not Ready',                  d: 0, c: () => S.tilt.nrT > CFG.thr.tiltDelay, val: () => `${S.tilt.queue} cut piece(s) waiting` },
  { id: 'COILER_OVL',  m: 'coiler', sev: 'critical', text: 'Coiler Motor Overload',                   d: 3, c: () => S.v.coilLoad >= CFG.thr.ovl, val: () => `Load = ${fmt(S.v.coilLoad, 0)} % (limit ${CFG.thr.ovl})` }
];
const SEVN = { critical: 3, warning: 2, info: 1 };

function logEvent(m, text, sev = 'info') {
  if (A.mute) return;
  A.hist.unshift({ n: A.seq++, defId: 'EVT', m, sev, text, detail: '', t0: new Date(), ackT: null, clearT: null, closeT: new Date(), closeBy: 'Event', count: 1, event: true });
  if (A.hist.length > 600) A.hist.length = 600;
  A.ver++;
}
function closeAlarm(a, by) {
  a.closeT = new Date(); a.closeBy = by;
  A.open = A.open.filter(x => x !== a);
  A.hist.unshift(a); if (A.hist.length > 600) A.hist.length = 600; A.ver++;
}
function autoClose(a) { if (a.sev === 'warning' && a.clearT && a.ackT) closeAlarm(a, 'Cleared & acknowledged'); }
function ackAlarm(a) { if (!a.ackT) { a.ackT = new Date(); A.ver++; autoClose(a); } }
function resetAlarm(a) { if (a.sev === 'critical' && a.clearT) { if (!a.ackT) a.ackT = new Date(); closeAlarm(a, 'Reset by operator'); return true; } return false; }

function evalAlarms(dt) {
  for (const d of ALARMS) {
    const on = !!d.c();
    const T = A.timers[d.id] || (A.timers[d.id] = { on: 0, off: 0 });
    if (on) { T.on += dt; T.off = 0; } else { T.off += dt; T.on = 0; }
    const o = A.open.find(x => x.defId === d.id);
    if (on && T.on >= d.d) {
      if (!o) {
        A.open.unshift({ n: A.seq++, defId: d.id, m: d.m, sev: d.sev, text: d.text, detail: d.val(), t0: new Date(), ackT: null, clearT: null, count: 1 });
        rec().alarms++; A.ver++;
      } else if (o.clearT) { o.clearT = null; o.ackT = null; o.count++; o.detail = d.val(); A.ver++; }
    } else if (!on && o && !o.clearT && T.off >= 2) { o.clearT = new Date(); A.ver++; autoClose(o); }
  }
}
const openOf = id => A.open.filter(a => a.m === id);
function mStatus(id) {
  const o = openOf(id);
  if (o.some(a => a.sev === 'critical')) return 'fault';
  if (o.some(a => a.sev === 'warning' && !a.clearT)) return 'warning';
  if (S.mode === 'stopped') return 'stopped';
  if (S.mode === 'paused') return 'paused';
  return 'running';
}
const STL = { running: 'RUNNING', warning: 'WARNING', fault: 'FAULT', stopped: 'STOPPED', paused: 'PAUSED' };

/* ───────────── physics step (dt = seconds) ───────────── */
function step(dt) {
  const v = S.v, sp = S.sp, run = S.mode === 'running';
  S.t += dt;
  const nz = (f, p) => Math.sin(S.t * f + p) * .6 + Math.sin(S.t * f * 2.7 + p * 1.9) * .4;
  const ap = (c, t, tau) => c + (t - c) * (1 - Math.exp(-dt / tau));
  for (const k in S.dist) { const d = S.dist[k]; if (d.t > 0) d.t -= dt; d.lvl = clamp(d.lvl + clamp((d.t > 0 ? 1 : 0) - d.lvl, -dt / 2.5, dt / 2.5), 0, 1); }
  const D = k => S.dist[k].lvl;

  /* line speed is the common reference for everything downstream */
  v.ref = clamp(v.ref + clamp((run ? sp.lineSpeed : 0) - v.ref, -9 * dt, 4.5 * dt), 0, 80);
  const mv = v.ref > .3 ? 1 : 0, rt = run && mv;
  v.haul = Math.max(0, v.ref * (1 - .06 * D('haulSlip')) + mv * .12 * nz(.9, 1));
  v.track = Math.max(0, v.haul * (1 - .06 * D('trackSlip')) + mv * .06 * nz(1.1, 2));

  /* extruders */
  v.mainRpm = ap(v.mainRpm, rt ? 60 + (v.ref - 10) * .8 + nz(.5, 3) * .5 : 0, 2.5);
  v.coexRpm = ap(v.coexRpm, rt ? 15 + (v.ref - 10) * .4 + nz(.6, 4) * .3 : 0, 2.5);
  v.mainLoad = clamp(ap(v.mainLoad, v.mainRpm > 1 ? 30 + (v.mainRpm - 60) / 40 * 60 + nz(.7, 5) * 1.4 : 0, 2), 0, 100);
  v.mainA = v.mainLoad > .5 ? 12 + v.mainLoad : 0;
  v.coexLoad = clamp(ap(v.coexLoad, v.coexRpm > 1 ? 25 + (v.coexRpm - 15) / 20 * 50 + nz(.8, 6) * 1.2 + 75 * D('coexLoad') : 0, 1.5), 0, 120);
  v.coexA = v.coexLoad > .5 ? 6 + v.coexLoad * .32 : 0;
  v.coexTemp = ap(v.coexTemp, 190 + nz(.12, 7) * .8, 8);
  for (let i = 0; i < 5; i++) {
    v.zones[i] = ap(v.zones[i], sp.zones[i] + (i === 3 ? 28 * D('extTemp') : 0) + nz(.13 + .02 * i, i) * .7, 7);
    let duty = clamp(.34 + (sp.zones[i] - v.zones[i]) * .12 - v.mainLoad * .0006, 0, 1);
    v.heater[i] = i === 3 ? Math.max(duty, D('extTemp')) : duty;
  }
  v.die = ap(v.die, sp.die + 16 * D('dieTemp') + nz(.11, 9) * .6, 6);
  v.dieDuty = clamp(.4 + (sp.die - v.die) * .12, 0, 1);
  v.melt = ap(v.melt, v.die + 4 + (v.mainRpm - 80) * .06 + nz(.17, 10) * .4, 5);
  v.meltP = ap(v.meltP, v.mainRpm > 1 ? 60 + v.mainRpm * 1.2 + nz(.4, 11) * 2 : 0, 3);

  /* cooling / calibration */
  v.vac = ap(v.vac, run ? sp.vacuum - (v.ref - 42) * .0015 + .35 * D('vacLoss') + nz(.3, 12) * .008 : 0, 2);
  v.vacWater = ap(v.vacWater, sp.vacWater + v.ref * .03 + nz(.05, 13) * .15, 25);
  v.spray = ap(v.spray, sp.sprayWater + v.ref * .05 + 10 * D('water') + nz(.05, 14) * .15, 8);
  v.sprayFlow = ap(v.sprayFlow, run ? 85 + nz(.2, 15) * 1.5 : 0, 2);

  /* laser printer */
  const pr = S.printer;
  pr.comm = D('printerComm') > .5 ? 'LOST' : 'ONLINE';
  pr.printing = rt && pr.comm === 'ONLINE';
  const dm = v.haul / 60 * dt;                 // metres of pipe pulled this step
  if (pr.printing) pr.marks += dm / CFG.product.markPitchM;

  /* haul-off + caterpillar */
  v.haulRpm = v.haul / (Math.PI * .2) * 20;
  v.haulLoad = v.haul > .3 ? clamp(20 + v.haul * .45 + nz(.6, 16), 0, 100) : 0;
  v.trackRpm = v.track / (Math.PI * .18) * 18;
  v.trackLoad = v.track > .3 ? clamp(18 + v.track * .4 + nz(.5, 17) + 14 * D('trackSlip'), 0, 100) : 0;

  /* cutter */
  const c = S.cut, stuck = D('cutterStuck') > .5;
  c.acc += dm;
  if (c.phase === 'idle' && c.acc >= sp.cutLength && mv) { c.acc -= sp.cutLength; c.phase = 'cut'; c.p = 0; c.dur = 0; c.counted = false; }
  if (c.phase !== 'idle') {
    c.dur += dt;
    if (stuck && !c.counted) { c.p = Math.min(c.p + dt / 1.8, .34); if (c.p >= .34) c.stuck += dt; }
    else { c.p = Math.min(1, c.p + dt / 1.8); c.stuck = 0; }
    if (!c.counted && c.p >= .4) { c.counted = true; c.count++; rec().cuts++; S.tilt.queue = Math.min(8, S.tilt.queue + 1); }
    if (c.p >= 1) { c.phase = 'idle'; c.last = c.dur; c.p = 0; }
  } else c.stuck = 0;

  /* tilting unit */
  const t = S.tilt;
  t.ready = D('tiltBlock') <= .5;
  if (t.state === 'idle' && t.queue > 0 && t.ready) { t.state = 'xfer'; t.p = 0; t.queue--; }
  if (t.state === 'xfer') { t.p += dt / 3.2; if (t.p >= 1) { t.state = 'idle'; t.p = 0; t.count++; rec().tilted++; } }
  t.nrT = (!t.ready && t.queue > 0) ? t.nrT + dt : 0;

  /* coiler: speed follows line speed, diameter grows as the coil fills */
  const k = S.coil;
  if (k.change > 0) k.change -= dt;
  k.len += dm;
  if (k.len >= sp.coilLength) {
    k.len -= sp.coilLength; k.done++; rec().coils++; k.change = 4;
    logEvent('coiler', `Coil #${k.done} completed (${fmt(sp.coilLength, 0)} m)`);
  }
  const fill = clamp(k.len / sp.coilLength, 0, 1);
  v.coilD = Math.sqrt(.16 + (1 - .16) * fill);
  v.coilRpm = ap(v.coilRpm, v.haul > .3 ? v.haul / (Math.PI * v.coilD) : 0, 1.2);
  v.coilLoad = v.haul > .3 ? clamp(ap(v.coilLoad, 35 + fill * 20 + nz(.5, 18) * 1.2 + 65 * D('coilerLoad'), 1.5), 0, 120) : ap(v.coilLoad, 0, 1);

  /* production totals */
  const R = rec();
  R.m += dm; R.kg += dm * CFG.product.kgPerM; R.totS += dt; if (rt) R.runS += dt;
  S.hourly[11] += dm; S.m10 += dm;
  if (!S.targetHit && R.m >= sp.shiftTargetM) { S.targetHit = true; logEvent('sys', `Shift target of ${fmt(sp.shiftTargetM, 0)} m reached`); }

  /* power model (kW) — every value derives from the same state */
  const ld = x => x / 100, hz = v.heater.reduce((a, b) => a + b, 0);
  const P = S.pw;
  P.ext = 55 * ld(v.mainLoad) * .92 + hz * 5;
  P.coex = 15 * ld(v.coexLoad) * .9 + 1.5 * clamp(.4 + (190 - v.coexTemp) * .1, 0, 1);
  P.die = 6 * v.dieDuty;
  P.vac = run ? 4.4 + .5 : .3;
  P.spray = run ? 2.6 : .2;
  P.laser = pr.printing ? .5 : .15;
  P.haul = 2.2 * ld(v.haulLoad) * 1.6;
  P.track = 3 * ld(v.trackLoad) * 1.6;
  P.cutter = c.phase !== 'idle' ? 2.4 : .25;
  P.tilt = t.state === 'xfer' ? 2.0 : .4;
  P.coiler = 2.2 * ld(v.coilLoad) * 1.8;
  P.aux = run ? 2.5 : .8;
  let tot = 0; for (const key in P) { tot += P[key]; S.eK[key] += P[key] * dt / 3600; }
  v.P = tot; R.kWh += tot * dt / 3600; S.e10 += tot * dt / 3600;
  v.V = 415 + nz(.07, 19) * 2.5;
  v.pf = clamp(run ? .955 + (v.mainLoad - 60) * .0004 + nz(.09, 20) * .004 : .88 + nz(.09, 20) * .01, .8, .99);
  const I = tot * 1000 / (Math.sqrt(3) * v.V * v.pf);
  v.I = [I * 1.012, I * .985, I * 1.003];

  /* alarms and per-machine status accounting */
  if (!S.warm) evalAlarms(dt);
  for (const m of MACH) { const s = mStatus(m.id), u = S.util[m.id]; if (s === 'running') u.run += dt; else if (s === 'warning') u.warn += dt; else if (s === 'fault') u.fault += dt; else u.stop += dt; }

  /* trend buffers */
  S.acc2 += dt; if (S.acc2 >= 2) { S.acc2 -= 2; S.h2.push({ speed: v.haul, melt: v.melt, vac: Math.abs(v.vac), P: tot, load: v.mainLoad }); if (S.h2.length > 150) S.h2.shift(); }
  S.acc10 += dt; if (S.acc10 >= 10) { S.h10.push({ rate: S.m10 / S.acc10 * 60, P: S.e10 / S.acc10 * 3600, speed: v.haul }); S.acc10 = 0; S.m10 = 0; S.e10 = 0; if (S.h10.length > 60) S.h10.shift(); }
}

/* ───────────── station read-outs (config-driven; add a row here and it appears on the mimic) ───────────── */
const stCls = id => ({ running: 'good', warning: 'warn', fault: 'bad' }[mStatus(id)] || '');
const STR = id => ['Status', () => STL[mStatus(id)], () => stCls(id)];
const RD = {
  ext: [
    ['Screw speed', () => `${fmt(S.v.mainRpm, 0)} RPM`],
    ['Barrel Z1–Z5', () => S.v.zones.map(z => fmt(z, 0)).join(' · ') + ' °C', () => Math.max(...S.v.zones) >= CFG.thr.zoneHH - 5 ? 'warn' : ''],
    ['Heaters', () => `AUTO · ${S.v.heater.filter(h => h > .15).length}/5 ON`],
    ['Motor load', () => `${fmt(S.v.mainLoad, 0)} %`, () => S.v.mainLoad > 85 ? 'warn' : ''],
    ['Motor current', () => `${fmt(S.v.mainA, 0)} A`],
    STR('ext')],
  coex: [
    ['Screw speed', () => `${fmt(S.v.coexRpm, 0)} RPM`],
    ['Motor load', () => `${fmt(S.v.coexLoad, 0)} %`, () => S.v.coexLoad >= 85 ? 'warn' : ''],
    ['Temperature', () => `${fmt(S.v.coexTemp, 0)} °C`],
    ['Stripe material', () => S.v.coexRpm > 1 ? 'BLUE · FEEDING' : 'BLUE · READY'],
    ['Motor current', () => `${fmt(S.v.coexA, 0)} A`],
    STR('coex')],
  die: [
    ['Die temperature', () => `${fmt(S.v.die, 0)} °C`, () => S.v.die >= CFG.thr.dieHi - 4 ? 'warn' : ''],
    ['Melt temperature', () => `${fmt(S.v.melt, 0)} °C`],
    ['Melt pressure', () => `${fmt(S.v.meltP, 0)} bar`],
    ['Die heaters', () => `AUTO · ${fmt(S.v.dieDuty * 100, 0)} %`],
    ['Pipe output', () => S.v.haul > .3 ? 'EXTRUDING' : 'STANDBY'],
    STR('die')],
  vac: [
    ['Vacuum pressure', () => `${fmt(S.v.vac, 2)} bar`, () => S.mode === 'running' && S.v.vac > CFG.thr.vacLow ? 'bad' : ''],
    ['Vacuum pump', () => S.mode === 'running' ? 'RUNNING' : 'STOPPED', () => S.mode === 'running' ? 'good' : ''],
    ['Water temperature', () => `${fmt(S.v.vacWater, 1)} °C`],
    ['Tank level', () => 'NORMAL', () => 'good'],
    STR('vac')],
  spray: [
    ['Cooling water temp', () => `${fmt(S.v.spray, 1)} °C`, () => S.v.spray >= CFG.thr.waterHi ? 'bad' : ''],
    ['Spray pump', () => S.mode === 'running' ? 'RUNNING' : 'STOPPED', () => S.mode === 'running' ? 'good' : ''],
    ['Circulation flow', () => `${fmt(S.v.sprayFlow, 0)} L/min`],
    ['Cooling', () => S.v.sprayFlow > 5 ? 'ACTIVE' : 'IDLE'],
    STR('spray')],
  laser: [
    ['Printer', () => S.printer.comm, () => S.printer.comm === 'ONLINE' ? 'good' : 'bad'],
    ['Printing', () => S.printer.printing ? 'ACTIVE' : 'IDLE'],
    ['Marking', () => S.printer.printing ? 'PRODUCTION MARK ON' : 'OFF'],
    ['Print speed', () => `${fmt(S.v.haul, 1)} m/min`],
    ['Batch code', () => batchCode()],
    ['Marks printed', () => fmt(S.printer.marks, 0)]],
  haul: [
    ['Line speed', () => `${fmt(S.v.haul, 1)} m/min`],
    ['Motor speed', () => `${fmt(S.v.haulRpm, 0)} RPM`],
    ['Motor load', () => `${fmt(S.v.haulLoad, 0)} %`],
    ['Traction', () => S.v.haul < .3 ? 'RELEASED' : (S.v.ref > 5 && Math.abs(S.v.haul - S.v.ref) / S.v.ref > CFG.thr.mismatch ? 'SLIP' : 'GRIPPING'), () => S.v.haul > .3 ? (Math.abs(S.v.haul - S.v.ref) / Math.max(S.v.ref, 1) > CFG.thr.mismatch ? 'bad' : 'good') : ''],
    STR('haul')],
  track: [
    ['Track speed', () => `${fmt(S.v.track, 1)} m/min`],
    ['Motor speed', () => `${fmt(S.v.trackRpm, 0)} RPM`],
    ['Synchronization', () => syncTxt(), () => syncCls()],
    ['Motor load', () => `${fmt(S.v.trackLoad, 0)} %`],
    STR('track')],
  cutter: [
    ['Cutting length', () => `${fmt(S.sp.cutLength, 2)} m`],
    ['Cutting cycle', () => ({ idle: 'WAITING', cut: S.cut.p < .4 ? 'CUTTING' : 'RETURN' }[S.cut.phase]), () => S.cut.stuck > 1 ? 'bad' : ''],
    ['Last cycle time', () => `${fmt(S.cut.last, 1)} s`],
    ['Cut count', () => fmt(S.cut.count, 0)],
    ['Cutting mode', () => 'AUTO · LENGTH'],
    STR('cutter')],
  tilt: [
    ['Tilting', () => ({ idle: 'READY', xfer: 'TILTING' }[S.tilt.state]), () => S.tilt.ready ? '' : 'bad'],
    ['Transfer', () => S.tilt.state === 'xfer' ? 'IN PROGRESS' : (S.tilt.queue ? `${S.tilt.queue} WAITING` : 'IDLE')],
    ['Product count', () => fmt(S.tilt.count, 0)],
    ['Mode', () => 'AUTOMATIC'],
    STR('tilt')],
  coiler: [
    ['Coiler speed', () => `${fmt(S.v.coilRpm, 1)} RPM`],
    ['Coil length', () => `${fmt(S.coil.len, 0)} / ${fmt(S.sp.coilLength, 0)} m`],
    ['Completed coils', () => fmt(S.coil.done, 0)],
    ['Winding', () => S.coil.change > 0 ? 'COIL COMPLETE' : (S.v.haul > .3 ? 'WINDING' : 'STOPPED'), () => S.coil.change > 0 ? 'good' : ''],
    ['Completion', () => `${fmt(S.coil.len / S.sp.coilLength * 100, 0)} %`],
    STR('coiler')]
};
/* extra rows for the Process page */
const PX = {
  ext: [['Motor power', () => `${fmt(S.pw.ext - S.v.heater.reduce((a, b) => a + b, 0) * 5, 1)} kW`], ['Heater power', () => `${fmt(S.v.heater.reduce((a, b) => a + b, 0) * 5, 1)} kW`]],
  coex: [['Motor power', () => `${fmt(S.pw.coex, 1)} kW`]],
  vac: [['Vacuum setpoint', () => `${fmt(S.sp.vacuum, 2)} bar`]],
  spray: [['Water setpoint', () => `${fmt(S.sp.sprayWater, 1)} °C`]],
  haul: [['Speed reference', () => `${fmt(S.v.ref, 1)} m/min`]],
  cutter: [['Next cut in', () => `${fmt(Math.max(0, S.sp.cutLength - S.cut.acc), 1)} m`]],
  coiler: [['Coil diameter', () => `${fmt(S.v.coilD, 2)} m`], ['Motor load', () => `${fmt(S.v.coilLoad, 0)} %`]]
};
const batchCode = () => { const d = new Date(); return `B${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(S.batch)}`; };
const syncDelta = () => S.v.haul > .3 ? (S.v.track - S.v.haul) / S.v.haul : 0;
const syncTxt = () => { const d = Math.abs(syncDelta()); return S.v.haul < .3 ? 'STANDBY' : d < .006 ? 'SYNCHRONISED' : d < CFG.thr.sync ? `DEVIATION ${fmt(syncDelta() * 100, 1)} %` : `ERROR ${fmt(syncDelta() * 100, 1)} %`; };
const syncCls = () => { const d = Math.abs(syncDelta()); return S.v.haul < .3 ? '' : d < .006 ? 'good' : d < CFG.thr.sync ? 'warn' : 'bad'; };

/* ───────────── SVG illustrations (pipe centre-line is always y = 140) ───────────── */
const led = (id, x, y) => `<circle data-led="${id}" cx="${x}" cy="${y}" r="5" fill="#6f86a0" stroke="#04101c" stroke-width="1.5"/>`;
const tx = (x, y, t, a = 'middle', s = 9, f = '#7f9ab4') => `<text x="${x}" y="${y}" text-anchor="${a}" font-size="${s}" fill="${f}" class="tx" letter-spacing=".06em">${t}</text>`;
const tube = (d, kind) => `<path d="${d}" fill="none" stroke="#8aa0b6" stroke-width="22"/><path d="${d}" fill="none" stroke="#0d1826" stroke-width="18"/><path d="${d}" fill="none" stroke="#b85a1c" stroke-width="10"/><path data-flow="${kind}" d="${d}" fill="none" stroke="#ffd58a" stroke-width="10" stroke-dasharray="12 12" opacity=".85"/>`;
const wavePath = (y, w) => { let d = `M-40 ${y}`; for (let x = -40; x < w + 60; x += 20) d += ` q10 -5 20 0`; return d; };
const roller = (id, cx, cy, r, dir) => `<g transform="translate(${cx} ${cy})"><g data-spin="${id}" data-dir="${dir}"><circle r="${r}" fill="url(#gRoll)" stroke="#b6c6d6" stroke-width="1.5"/><circle r="${r - 5}" fill="none" stroke="#1d2832" stroke-width="5"/><line x1="${-r}" x2="${r}" y1="0" y2="0" stroke="#2a3a4b" stroke-width="3"/><line y1="${-r}" y2="${r}" x1="0" x2="0" stroke="#2a3a4b" stroke-width="3"/><circle r="5" fill="#d0dbe6"/></g></g>`;
const bandsAt = (xs, y, h, w, idp, r = 3) => xs.map((x, i) => `<rect id="${idp}${i}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="#2a6fb0" stroke="#0b1826" stroke-width="1.5"/>`).join('');
const heatColor = t => { const k = clamp((t - 150) / 85, 0, 1), c = k < .55 ? [[42, 111, 176], [245, 180, 65], k / .55] : [[245, 180, 65], [255, 80, 58], (k - .55) / .45]; return `rgb(${[0, 1, 2].map(i => Math.round(c[0][i] + (c[1][i] - c[0][i]) * c[2])).join(',')})`; };

const ART = {
  ext: () => `
    <rect x="10" y="212" width="400" height="14" rx="3" fill="url(#gSteelD)"/><rect x="40" y="196" width="24" height="16" fill="#27384c"/><rect x="300" y="196" width="24" height="16" fill="#27384c"/>
    <rect x="6" y="104" width="78" height="78" rx="9" fill="url(#gPaint)" stroke="#4b86c0"/>${[16, 26, 36, 46, 56, 66, 76].map(x => `<line x1="${x}" x2="${x}" y1="110" y2="176" stroke="#0d2a47" stroke-width="3"/>`).join('')}
    <rect x="84" y="94" width="64" height="94" rx="6" fill="url(#gPaintG)" stroke="#8aa0b6"/>${tx(116, 142, 'GEARBOX', 'middle', 8, '#dfe9f3')}${led('ext', 116, 108)}
    <rect x="148" y="126" width="12" height="28" fill="url(#gSteelD)"/>
    <rect x="160" y="118" width="196" height="44" rx="4" fill="url(#gSteel)" stroke="#a9bbcd"/>
    <defs><pattern id="pScrewMain" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M-2 18 L18 -2" stroke="#cfeaff" stroke-width="3.5" opacity=".75"/></pattern></defs>
    <rect x="164" y="132" width="188" height="16" fill="#0b1522" opacity=".6"/><rect x="164" y="132" width="188" height="16" fill="url(#pScrewMain)"/>
    ${bandsAt([170, 208, 246, 284, 322], 108, 62, 30, 'hb-', 4)}
    ${[0, 1, 2, 3, 4].map(i => `<text id="zt-${i}" x="${185 + i * 38}" y="102" text-anchor="middle" font-size="9" fill="#a9c4dd" class="tx">---</text>`).join('')}
    <polygon points="188,34 270,34 244,108 214,108" fill="url(#gSteel)" stroke="#b5c6d7"/><rect x="182" y="28" width="94" height="9" rx="2" fill="url(#gSteelD)"/>
    <g>${[[206, 56], [222, 70], [236, 52], [214, 86], [230, 90]].map(([x, y], i) => `<circle class="gran" style="animation-delay:${i * .35}s" cx="${x}" cy="${y}" r="3.2" fill="#e9eff6"/>`).join('')}</g>
    <rect x="206" y="106" width="34" height="14" fill="url(#gSteelD)"/>
    <rect x="356" y="112" width="14" height="56" rx="2" fill="url(#gSteel)" stroke="#a9bbcd"/><rect x="370" y="120" width="10" height="40" fill="url(#gSteelD)"/>
    ${tube('M380 140 H420', 'melt')}
    ${tx(260, 186, 'EXTRUDER Ø65 · L/D 30', 'middle', 9)}${tx(260, 241, 'MELT FLOW →', 'middle', 8, '#c8803a')}`,
  coex: () => `
    ${tube('M0 140 H300', 'melt')}
    <rect x="84" y="153" width="16" height="50" fill="#27384c"/><rect x="214" y="153" width="16" height="50" fill="#27384c"/><rect x="60" y="200" width="200" height="10" rx="3" fill="url(#gSteelD)"/>
    <rect x="112" y="82" width="40" height="46" fill="url(#gPaintG)" stroke="#8aa0b6"/>
    <rect x="4" y="42" width="48" height="54" rx="7" fill="url(#gPaint)" stroke="#4b86c0"/>${[14, 24, 34, 44].map(x => `<line x1="${x}" x2="${x}" y1="48" y2="90" stroke="#0d2a47" stroke-width="3"/>`).join('')}
    <rect x="52" y="48" width="32" height="42" rx="5" fill="url(#gPaintG)" stroke="#8aa0b6"/>${led('coex', 68, 58)}
    <rect x="84" y="56" width="120" height="26" rx="3" fill="url(#gSteel)" stroke="#a9bbcd"/>
    <defs><pattern id="pScrewCoex" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M-2 14 L14 -2" stroke="#cfeaff" stroke-width="3" opacity=".75"/></pattern></defs>
    <rect x="88" y="63" width="112" height="12" fill="#0b1522" opacity=".6"/><rect x="88" y="63" width="112" height="12" fill="url(#pScrewCoex)"/>
    ${bandsAt([96, 130, 164], 50, 38, 22, 'hc-', 3)}
    <polygon points="112,14 160,14 146,56 126,56" fill="#1d5c9c" stroke="#5aa6ec"/><rect x="108" y="9" width="56" height="7" rx="2" fill="url(#gSteelD)"/>${tx(136, 38, 'STRIPE', 'middle', 7, '#cfe8ff')}
    ${tube('M204 69 H300', 'coex')}
    ${tx(150, 236, 'MELT ADAPTER · MAIN FLOW →', 'middle', 8, '#c8803a')}${tx(150, 252, 'CO-EXTRUDER Ø30 · COLOUR STRIPE', 'middle', 9)}`,
  die: () => `
    ${tube('M0 140 H46', 'melt')}${tube('M0 69 H70 V104', 'coex')}
    <rect x="44" y="96" width="114" height="88" rx="10" fill="url(#gPaint)" stroke="#5a95cc"/>
    <rect x="54" y="84" width="34" height="16" rx="3" fill="url(#gSteelD)" stroke="#a9bbcd"/>
    ${bandsAt([58, 96, 132], 90, 100, 14, 'hd-', 3)}
    <rect id="die-glow" x="44" y="96" width="114" height="88" rx="10" fill="url(#gGlow)" opacity=".3"/>
    <polygon points="158,108 200,120 214,126 214,154 200,160 158,172" fill="url(#gSteel)" stroke="#a9bbcd"/><rect x="208" y="124" width="9" height="32" fill="url(#gSteelD)"/>
    <line x1="122" y1="96" x2="122" y2="74" stroke="#9db3c7" stroke-width="2"/><circle cx="122" cy="72" r="4" fill="#ffd27c"/>
    ${led('die', 100, 116)}${tx(101, 170, 'DIE Ø20', 'middle', 8, '#dfe9f3')}
    ${tx(150, 241, 'CROSS-HEAD DIE · PIPE EXITS →', 'middle', 8, '#c8803a')}`,
  vac: () => `
    <rect x="34" y="192" width="18" height="26" fill="#27384c"/><rect x="306" y="192" width="18" height="26" fill="#27384c"/><rect x="10" y="216" width="340" height="8" rx="3" fill="url(#gSteelD)"/>
    <defs><clipPath id="cpVac"><rect x="10" y="88" width="340" height="104" rx="10"/></clipPath></defs>
    <rect x="10" y="88" width="340" height="104" rx="10" fill="#10324f" opacity=".42"/>
    <g clip-path="url(#cpVac)"><rect x="10" y="120" width="340" height="80" fill="url(#gWater)"/><path class="wave" d="${wavePath(120, 360)} V130 H-40Z" fill="#6fcff3" opacity=".35"/>
      ${[40, 95, 150, 215, 270, 310].map((x, i) => `<circle class="bub" style="animation-delay:${i * .45}s" cx="${x}" cy="184" r="2.4" fill="#e6f7ff"/>`).join('')}</g>
    <rect x="10" y="88" width="340" height="104" rx="10" fill="none" stroke="#86a2bd" stroke-width="2.5"/>
    <rect x="150" y="98" width="72" height="20" rx="3" fill="#ffffff" opacity=".07" stroke="#86a2bd"/>
    <rect x="10" y="78" width="340" height="14" rx="4" fill="url(#gSteelD)" stroke="#9db3c7"/>${[40, 120, 200, 280].map(x => `<rect x="${x}" y="74" width="14" height="8" fill="#9db3c7"/>`).join('')}
    <rect x="294" y="54" width="12" height="26" fill="url(#gSteel)"/><rect x="280" y="18" width="60" height="38" rx="7" fill="url(#gPaint)" stroke="#4b86c0"/>${tx(310, 40, 'VAC PUMP', 'middle', 7, '#dfe9f3')}${led('vac', 328, 28)}
    <rect x="86" y="62" width="8" height="18" fill="url(#gSteel)"/><circle cx="90" cy="40" r="23" fill="#0b1522" stroke="#9db3c7" stroke-width="3"/>
    <path d="M72 52 A23 23 0 1 1 108 52" fill="none" stroke="#2f6fa8" stroke-width="2" stroke-dasharray="2 4"/>
    <g id="vac-needle" transform="rotate(-100 90 40)"><line x1="90" y1="40" x2="90" y2="22" stroke="#ff7d6a" stroke-width="2.2" stroke-linecap="round"/></g><circle cx="90" cy="40" r="3" fill="#cfe0f0"/>${tx(90, 56, 'bar', 'middle', 7)}
    <rect x="2" y="122" width="10" height="36" rx="2" fill="url(#gRubber)"/><rect x="348" y="122" width="10" height="36" rx="2" fill="url(#gRubber)"/>
    ${tx(180, 242, 'VACUUM CALIBRATION TANK', 'middle', 9)}`,
  spray: () => `
    <rect x="30" y="202" width="18" height="16" fill="#27384c"/><rect x="292" y="202" width="18" height="16" fill="#27384c"/><rect x="10" y="216" width="320" height="8" rx="3" fill="url(#gSteelD)"/>
    <defs><clipPath id="cpSpr"><rect x="10" y="92" width="320" height="110" rx="8"/></clipPath></defs>
    <rect x="10" y="92" width="320" height="110" rx="8" fill="#10324f" opacity=".32"/>
    <g clip-path="url(#cpSpr)"><rect x="10" y="176" width="320" height="30" fill="url(#gWater)"/><path class="wave" d="${wavePath(176, 340)} V186 H-40Z" fill="#6fcff3" opacity=".3"/></g>
    <rect x="10" y="92" width="320" height="110" rx="8" fill="none" stroke="#86a2bd" stroke-width="2.5"/>
    ${[44, 94, 144, 194, 244, 294].map(x => `<polygon points="${x - 3},106 ${x + 3},106 ${x + 24},134 ${x - 24},134" fill="#8fd8ff" opacity=".14"/><line class="spr" x1="${x}" y1="108" x2="${x}" y2="130" stroke="#9fe0ff" stroke-width="2.2"/><line class="spr" x1="${x - 9}" y1="108" x2="${x - 17}" y2="128" stroke="#9fe0ff" stroke-width="2"/><line class="spr" x1="${x + 9}" y1="108" x2="${x + 17}" y2="128" stroke="#9fe0ff" stroke-width="2"/><rect x="${x - 4}" y="62" width="8" height="46" fill="url(#gSteel)"/><rect x="${x - 7}" y="100" width="14" height="8" rx="2" fill="url(#gSteelD)"/>`).join('')}
    <rect x="10" y="84" width="320" height="12" rx="3" fill="url(#gSteelD)" stroke="#9db3c7"/><rect x="22" y="54" width="296" height="10" rx="4" fill="url(#gSteel)"/>
    <path d="M300 214 H336 V59 H316" fill="none" stroke="#86a2bd" stroke-width="8"/><path d="M300 214 H336 V59 H316" fill="none" stroke="#0d1826" stroke-width="4"/><path data-flow="water" d="M300 214 H336 V59 H316" fill="none" stroke="#7fd6ff" stroke-width="4" stroke-dasharray="8 10"/>
    <rect x="236" y="206" width="70" height="28" rx="6" fill="url(#gPaint)" stroke="#4b86c0"/><circle cx="244" cy="220" r="11" fill="url(#gRoll)"/>${led('spray', 292, 213)}${tx(272, 228, 'PUMP', 'middle', 7, '#dfe9f3')}
    ${tx(120, 242, 'SPRAY COOLING TANK', 'middle', 9)}`,
  laser: () => `
    <rect x="46" y="84" width="176" height="112" rx="6" fill="none" stroke="#f5b441" stroke-opacity=".7" stroke-width="1.5" stroke-dasharray="6 4"/>
    <rect x="52" y="68" width="156" height="14" rx="3" fill="url(#gPaintG)"/><rect x="54" y="68" width="12" height="128" fill="url(#gPaintG)" opacity=".8"/><rect x="194" y="68" width="12" height="128" fill="url(#gPaintG)" opacity=".8"/>
    <rect x="104" y="42" width="66" height="38" rx="5" fill="url(#gPaint)" stroke="#4b86c0"/>${tx(137, 64, 'LASER', 'middle', 8, '#dfe9f3')}
    <rect x="130" y="80" width="14" height="14" fill="url(#gSteelD)"/>
    <rect x="164" y="28" width="46" height="9" rx="2" fill="url(#gSteelD)"/><rect x="200" y="14" width="10" height="24" fill="url(#gSteelD)"/>
    <line id="laser-beam" class="beam" x1="137" y1="94" x2="137" y2="131" stroke="#ff4a5a" stroke-width="2.6"/>
    <circle id="laser-spot" class="beam" cx="137" cy="132" r="6" fill="#ff6a7a"/>
    <rect x="228" y="60" width="48" height="124" rx="5" fill="url(#gPaintG)" stroke="#8aa0b6"/><rect x="233" y="68" width="38" height="36" rx="2" fill="#06121e" stroke="#3a82c4"/>
    <text id="lcd-a" x="252" y="82" text-anchor="middle" font-size="7.5" fill="#6ae8b4" class="tx">---</text><text id="lcd-b" x="252" y="94" text-anchor="middle" font-size="6.5" fill="#9fd1ff" class="tx">---</text>${led('laser', 252, 120)}
    <polygon points="64,184 76,184 70,172" fill="#f5b441"/>${tx(70, 182, '!', 'middle', 7, '#2a1c00')}
    ${tx(137, 226, 'LASER MARKING · CLASS 4 ENCLOSURE', 'middle', 8)}${tx(137, 240, 'MARKING STARTS HERE →', 'middle', 8, '#c8803a')}`,
  haul: () => `
    <rect x="18" y="58" width="264" height="164" rx="10" fill="#0e2036" opacity=".55" stroke="#3b5f82"/><rect x="18" y="58" width="264" height="18" rx="6" fill="url(#gPaintG)"/><rect x="18" y="204" width="264" height="18" rx="6" fill="url(#gPaintG)"/>
    ${[70, 150, 230].map((x, i) => roller('hu' + i, x, 105, 26, -1) + roller('hl' + i, x, 175, 26, 1)).join('')}
    <rect x="216" y="20" width="62" height="34" rx="6" fill="url(#gPaint)" stroke="#4b86c0"/>${led('haul', 262, 30)}${tx(247, 46, 'DRIVE', 'middle', 7, '#dfe9f3')}
    ${tx(150, 244, 'HAUL-OFF · 3-PAIR TRACTION ROLLERS', 'middle', 9)}`,
  track: () => `
    <rect x="30" y="62" width="262" height="18" rx="4" fill="url(#gPaintG)"/><rect x="30" y="200" width="262" height="18" rx="4" fill="url(#gPaintG)"/><rect x="30" y="62" width="12" height="156" fill="url(#gPaintG)" opacity=".75"/><rect x="280" y="62" width="12" height="156" fill="url(#gPaintG)" opacity=".75"/>
    <rect x="52" y="84" width="216" height="48" rx="24" fill="none" stroke="#223446" stroke-width="10"/><rect id="belt-u" pathLength="480" x="52" y="84" width="216" height="48" rx="24" fill="none" stroke="#a9bccf" stroke-width="10" stroke-dasharray="16 4"/>
    <rect x="52" y="148" width="216" height="48" rx="24" fill="none" stroke="#223446" stroke-width="10"/><rect id="belt-l" pathLength="480" x="52" y="148" width="216" height="48" rx="24" fill="none" stroke="#a9bccf" stroke-width="10" stroke-dasharray="16 4"/>
    ${[[76, 108, -1], [244, 108, -1], [76, 172, 1], [244, 172, 1]].map(([x, y, d], i) => `<g transform="translate(${x} ${y})"><g data-spin="ts${i}" data-dir="${d}"><circle r="15" fill="#13202f" stroke="#8aa0b6" stroke-width="2"/>${[0, 60, 120].map(a => `<line x1="-14" x2="14" y1="0" y2="0" stroke="#8aa0b6" stroke-width="3" transform="rotate(${a})"/>`).join('')}</g></g>`).join('')}
    <rect x="236" y="20" width="58" height="34" rx="6" fill="url(#gPaint)" stroke="#4b86c0"/>${led('track', 280, 30)}${tx(265, 46, 'DRIVE', 'middle', 7, '#dfe9f3')}
    ${tx(160, 238, 'CATERPILLAR TRACK · SYNCHRONISED WITH HAUL-OFF', 'middle', 8.5)}`,
  cutter: () => `
    <rect x="84" y="44" width="14" height="170" fill="url(#gPaintG)"/><rect x="182" y="44" width="14" height="170" fill="url(#gPaintG)"/><rect x="84" y="44" width="112" height="22" rx="3" fill="url(#gPaint)" stroke="#4b86c0"/>
    <rect x="128" y="20" width="24" height="28" rx="3" fill="url(#gSteel)" stroke="#a9bbcd"/>
    <rect x="116" y="152" width="48" height="14" rx="2" fill="url(#gSteelD)" stroke="#9db3c7"/><rect x="120" y="166" width="40" height="48" fill="#27384c"/>
    <g id="cut-blade" transform="translate(0 0)"><rect x="137" y="44" width="6" height="26" fill="url(#gSteel)"/><rect x="116" y="68" width="48" height="12" rx="2" fill="url(#gSteelD)" stroke="#9db3c7"/><rect x="126" y="80" width="28" height="40" fill="url(#gSteel)" stroke="#c9d6e3"/><polygon points="126,120 154,120 140,128" fill="#e6eef6" stroke="#c9d6e3"/></g>
    <g id="cut-sp" class="sparks">${[[-14, -8], [-8, -14], [0, -16], [8, -14], [14, -8]].map(([a, b]) => `<line x1="140" y1="148" x2="${140 + a * 1.6}" y2="${148 + b * 1.6}" stroke="#ffd27c" stroke-width="2"/>`).join('')}</g>
    <circle cx="36" cy="158" r="10" fill="url(#gRoll)"/><circle cx="244" cy="158" r="10" fill="url(#gRoll)"/><rect x="30" y="168" width="12" height="46" fill="#27384c"/><rect x="238" y="168" width="12" height="46" fill="#27384c"/>
    <rect x="206" y="70" width="52" height="64" rx="5" fill="url(#gPaintG)" stroke="#8aa0b6"/><rect x="211" y="76" width="42" height="28" rx="2" fill="#06121e" stroke="#3a82c4"/><text id="cut-cnt" x="232" y="94" text-anchor="middle" font-size="11" fill="#9fd1ff" class="tx">0</text>${led('cutter', 232, 118)}
    ${tx(140, 244, 'AUTOMATIC CUTTER', 'middle', 9)}<text id="cut-len" x="140" y="258" text-anchor="middle" font-size="9" fill="#6bb8ea" class="tx">6.00 m</text>`,
  tilt: () => `
    <rect x="10" y="214" width="340" height="10" rx="3" fill="url(#gSteelD)"/><rect x="40" y="170" width="14" height="44" fill="#27384c"/><rect x="200" y="190" width="14" height="24" fill="#27384c"/>
    <line id="tilt-cyl" x1="206" y1="214" x2="150" y2="160" stroke="#b8c7d6" stroke-width="8" stroke-linecap="round"/><line id="tilt-rod" x1="206" y1="214" x2="150" y2="160" stroke="#5c7189" stroke-width="3" stroke-linecap="round"/>
    <circle cx="24" cy="156" r="7" fill="#cbd6e1" stroke="#3b4e62" stroke-width="2"/>
    <g id="tilt-table" transform="rotate(0 24 156)"><rect x="24" y="150" width="216" height="10" rx="2" fill="url(#gSteelD)" stroke="#9db3c7"/>${[50, 100, 150, 200].map(x => `<circle cx="${x}" cy="146" r="4.5" fill="url(#gRoll)"/>`).join('')}
      <g id="tilt-piece" opacity="0"><rect x="40" y="132" width="180" height="16" rx="2" fill="url(#gPipe)"/><rect x="40" y="135" width="180" height="3" fill="#2589ff"/></g></g>
    <polygon points="240,168 264,178 264,190 240,180" fill="url(#gSteelD)" stroke="#9db3c7"/>
    <path d="M264 172 V224 H350 V172" fill="rgba(255,255,255,.03)" stroke="#8aa2ba" stroke-width="3"/><g id="tilt-stack"></g>
    ${led('tilt', 36, 130)}${tx(150, 244, 'TILTING UNIT · PRODUCT TRANSFER', 'middle', 9)}${tx(307, 242, 'RACK', 'middle', 8)}`,
  coiler: () => `
    <rect x="20" y="224" width="300" height="12" rx="3" fill="url(#gSteelD)"/><rect x="176" y="130" width="28" height="94" fill="url(#gPaintG)"/>
    <rect x="276" y="96" width="54" height="44" rx="6" fill="url(#gPaint)" stroke="#4b86c0"/>${tx(303, 122, 'DRIVE', 'middle', 7, '#dfe9f3')}${led('coiler', 318, 106)}
    <circle cx="190" cy="118" r="104" fill="#243a52" opacity=".5" stroke="#7f95ab" stroke-width="3"/>
    <circle id="coil-wound" cx="190" cy="118" r="60" fill="none" stroke="#4b6176" stroke-width="48"/>
    <g id="coil-spin" transform="rotate(0 190 118)"><path id="coil-spiral" d="" fill="none" stroke="#2589ff" stroke-width="3"/>${[0, 60, 120, 180, 240, 300].map(a => `<line x1="190" y1="${118 - 40}" x2="190" y2="${118 - 100}" stroke="#aebfd0" stroke-opacity=".3" stroke-width="7" transform="rotate(${a} 190 118)"/>`).join('')}</g>
    <circle id="coil-outer" cx="190" cy="118" r="84" fill="none" stroke="#a9bbcd" stroke-width="2"/>
    <circle cx="190" cy="118" r="36" fill="url(#gSteel)" stroke="#9db3c7"/><circle cx="190" cy="118" r="14" fill="#1b2a3b" stroke="#c9d6e3" stroke-width="3"/>
    <circle cx="190" cy="118" r="104" fill="none" stroke="#9db3c7" stroke-width="3"/>
    <circle cx="112" cy="124" r="8" fill="url(#gRoll)"/><circle cx="112" cy="156" r="8" fill="url(#gRoll)"/><rect x="108" y="124" width="8" height="32" fill="none"/>
    ${tx(110, 262, 'COILER · TENSION-CONTROLLED WINDING', 'start', 9)}`
};

/* ───────────── mimic page ───────────── */
const mimic = { z: 1, rd: [], flows: [], spins: [], el: {}, sel: 0 };
const AN = { pipe: 0, melt: 0, coex: 0, water: 0, screw: 0, screwC: 0, trk: 0, spinH: 0, spinT: 0, coil: 0, lastStack: -1, lastR: -1, lastZ: '' };
const VIS = 2.2; // visual scale: px/s of pipe travel per m/min of line speed (not to scale)

function renderMimic() {
  const host = $('#page-mimic');
  const stations = MACH.map(m => `
    <div class="stn" id="stn-${m.id}" style="width:${m.w}px" data-id="${m.id}">
      <div class="stn-head"><span class="seq">${m.seq}</span><b>${m.name}</b><span class="chip" data-st="${m.id}">—</span></div>
      <div class="art"><svg viewBox="0 0 ${m.w} 280" width="${m.w}" height="280" role="img" aria-label="${m.name} illustration">${ART[m.id]()}</svg></div>
      <dl class="rd">${RD[m.id].map((r, i) => `<div><dt>${r[0]}</dt><dd data-b="rd.${m.id}.${i}">—</dd></div>`).join('')}</dl>
    </div>`).join('');
  const X = id => MBY[id].x + 20;
  host.innerHTML = `
    <article class="panel" style="padding:1rem 1.1rem">
      <div class="mimic-head">
        <div class="mimic-brand"><img class="mimic-logo" src="assets/rmtech-logo.png" alt="RMTECH — Innovate • Engineer • Transform" width="1100" height="393">
          <div><h2>Extrusion Line 01 — Process Mimic</h2><p>${CFG.product.name} · 11 stations · left → right</p></div></div>
        <div class="disc"><span class="tag sim">SIMULATION MODE</span><span class="tag sim">DEMO DATA ONLY</span><span class="tag sim">NO LIVE MACHINE CONNECTION</span></div>
      </div>
      <div class="kpis">
        <div><small>LINE SPEED</small><strong data-b="k.speed">—</strong></div>
        <div><small>EXTRUDER SCREW</small><strong data-b="k.rpm">—</strong></div>
        <div><small>MAIN MOTOR LOAD</small><strong data-b="k.load">—</strong></div>
        <div><small>SHIFT OUTPUT</small><strong data-b="k.len">—</strong></div>
        <div><small>CUTS · COILS</small><strong data-b="k.cc">—</strong></div>
        <div><small>ACTIVE ALARMS</small><strong data-b="k.alm">—</strong></div>
      </div>
      <div class="navstrip">
        <button class="btn sm" data-scroll="-1" aria-label="Scroll left">◀</button>
        <div class="chips" id="stnChips">${MACH.map(m => `<button data-goto-stn="${m.id}"><b>${m.seq}</b>${m.name}</button>`).join('')}</div>
        <button class="btn sm" data-scroll="1" aria-label="Scroll right">▶</button>
        <div class="zoom"><button class="btn sm" data-zoom="-">−</button><span id="zoomLbl">100%</span><button class="btn sm" data-zoom="+">+</button><button class="btn sm" data-zoom="fit">Fit</button></div>
      </div>
      <div class="hint">SCROLL → TO FOLLOW THE PROCESS · MATERIAL FLOWS LEFT TO RIGHT</div>
      <div class="scroller" id="scroller" tabindex="0" aria-label="Extrusion line, scroll horizontally">
        <div class="track" id="track">
          <div class="flow-ribbon" id="flowRibbon"><span>MATERIAL FLOW →</span></div>
          <div class="pipe-layer">
            <div class="pipe" id="pipe" style="left:${X('die') + 208}px;top:${30 + 44 + 140 - 8}px;width:${X('coiler') + 160 - (X('die') + 208)}px"></div>
            <div class="pipe-mark" id="pipeMark" style="left:${X('laser') + 137}px;top:${30 + 44 + 140 - 8}px;width:${X('coiler') + 160 - (X('laser') + 137)}px"></div>
          </div>
          <div class="stations">${stations}</div>
        </div>
      </div>
      <div class="legend" style="margin-top:.7rem"><span><i style="background:var(--green)"></i>Running</span><span><i style="background:var(--amber)"></i>Warning</span><span><i style="background:var(--red)"></i>Fault</span><span><i style="background:#2589ff"></i>Co-extruded stripe</span><span><i style="background:#ff9a3c"></i>Melt flow</span><span><i style="background:#9db3c7"></i>Pipe (travels left → right)</span></div>
    </article>
    <article class="panel" style="margin-top:.8rem">
      <div class="panel-head"><div><h3>Simulation panel</h3><p>Browser simulation only — these controls never reach real machinery.</p></div>
        <div class="simctl" role="group" aria-label="Simulation controls"><button class="sbtn go" data-sim="start">▶ Start</button><button class="sbtn warn" data-sim="pause">❚❚ Pause</button><button class="sbtn go" data-sim="resume">⏵ Resume</button><button class="sbtn reset" data-sim="reset">↺ Reset</button></div></div>
      <div class="sim-panel">
        <div class="fld"><label>LINE SPEED SETPOINT · <span data-b="set.speed">—</span></label><input type="range" id="setSpeed" min="${CFG.limits.speed[0]}" max="${CFG.limits.speed[1]}" step="1" value="${S.sp.lineSpeed}"></div>
        <div class="fld"><label>CUT LENGTH (m)</label><select id="setCut">${[3, 4, 5, 6, 8, 10, 12].map(n => `<option ${n === S.sp.cutLength ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        <div class="fld"><label>COIL LENGTH (m)</label><input type="number" id="setCoil" min="${CFG.limits.coil[0]}" max="${CFG.limits.coil[1]}" step="50" value="${S.sp.coilLength}"></div>
        <div class="fld"><label>DEMO FAULT GENERATOR</label><div class="row"><select data-scen>${SCEN.map(s => `<option value="${s.k}">${s.label}</option>`).join('')}</select><button class="btn" data-inject>Inject</button><button class="btn" data-clearfaults>Clear</button></div></div>
        <label class="chk"><input type="checkbox" id="autoEvt" ${AUTO ? 'checked' : ''}> Occasional automatic demo events</label>
      </div>
    </article>
    <div class="notice"><b>Simulation disclaimer:</b> every value, alarm and animation on this screen is generated in your browser for presentation only. No PLC, HMI, sensor or machine is connected, and nothing here can start, stop or control equipment. <b>Process note:</b> the 11-station sequence is fixed. Cut-to-length transfer (Cutter → Tilting Unit) and winding (Coiler) are shown as parallel take-off functions of the same line speed; layout is illustrative and not to scale.</div>`;
  const q = s => $(s, host);
  mimic.el = { scroller: q('#scroller'), track: q('#track'), pipe: q('#pipe'), mark: q('#pipeMark'), ribbon: q('#flowRibbon'), chips: q('#stnChips') };
  mimic.flows = $$('[data-flow]', host).map(el => ({ el, kind: el.dataset.flow }));
  mimic.spins = $$('[data-spin]', host).map(el => ({ el, id: el.dataset.spin, dir: +el.dataset.dir, cx: 0, cy: 0 }));
  mimic.screws = { main: $('#pScrewMain'), coex: $('#pScrewCoex') };
  const g = id => $('#' + id);
  mimic.el.bands = [0, 1, 2, 3, 4].map(i => g('hb-' + i)); mimic.el.zt = [0, 1, 2, 3, 4].map(i => g('zt-' + i));
  mimic.el.hc = [0, 1, 2].map(i => g('hc-' + i)); mimic.el.hd = [0, 1, 2].map(i => g('hd-' + i));
  Object.assign(mimic.el, { dieGlow: g('die-glow'), needle: g('vac-needle'), beam: g('laser-beam'), spot: g('laser-spot'), lcdA: g('lcd-a'), lcdB: g('lcd-b'),
    blade: g('cut-blade'), sparks: g('cut-sp'), cutCnt: g('cut-cnt'), cutLen: g('cut-len'), table: g('tilt-table'), piece: g('tilt-piece'), cyl: g('tilt-cyl'), rod: g('tilt-rod'), stack: g('tilt-stack'),
    beltU: g('belt-u'), beltL: g('belt-l'), spin: g('coil-spin'), wound: g('coil-wound'), outer: g('coil-outer'), spiral: g('coil-spiral') });
  setZoom(window.innerWidth < 700 ? .8 : 1);
  mimic.el.scroller.addEventListener('scroll', markActiveStation, { passive: true });
}

function setZoom(z) {
  mimic.z = clamp(z, .3, 1.6);
  mimic.el.track.style.zoom = mimic.z;
  $('#zoomLbl').textContent = Math.round(mimic.z * 100) + '%';
  markActiveStation();
}
function markActiveStation() {
  if (!mimic.el.scroller) return;
  const cx = (mimic.el.scroller.scrollLeft + mimic.el.scroller.clientWidth / 2) / mimic.z - 20;
  const m = MACH.find(m => cx >= m.x && cx < m.x + m.w) || MACH[cx < 0 ? 0 : MACH.length - 1];
  $$('#stnChips button').forEach(b => b.classList.toggle('on', b.dataset.gotoStn === m.id));
  $$('.stn').forEach(s => s.classList.toggle('sel', s.dataset.id === m.id));
}
function gotoStation(id) { const m = MBY[id]; mimic.el.scroller.scrollTo({ left: Math.max(0, (m.x + 20 - 14) * mimic.z), behavior: 'smooth' }); }

/* spiral stripe on the wound coil + pipe stack in the rack */
function coilGeometry() {
  const Rc = 36 + (S.v.coilD - .4) / .6 * 60, mid = (36 + Rc) / 2;
  if (Math.abs(Rc - AN.lastR) < .25) return; AN.lastR = Rc;
  mimic.el.wound.setAttribute('r', mid.toFixed(1)); mimic.el.wound.setAttribute('stroke-width', Math.max(1, Rc - 36).toFixed(1));
  mimic.el.outer.setAttribute('r', Rc.toFixed(1));
  let d = ''; const turns = 5;
  for (let i = 0; i <= 90; i++) { const f = i / 90, a = f * turns * Math.PI * 2, r = 38 + (Rc - 38) * f; d += `${i ? 'L' : 'M'}${(190 + r * Math.cos(a)).toFixed(1)} ${(118 + r * Math.sin(a)).toFixed(1)}`; }
  mimic.el.spiral.setAttribute('d', d);
}
function stackGeometry() {
  const n = S.tilt.count % 10; if (n === AN.lastStack) return; AN.lastStack = n;
  const pos = []; [4, 3, 2, 1].forEach((cnt, row) => { for (let i = 0; i < cnt; i++) pos.push([283 + i * 13 + row * 6.5, 216 - row * 11.5]); });
  mimic.el.stack.innerHTML = pos.slice(0, n).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6" fill="#53687e" stroke="#9db3c7"/><circle cx="${x}" cy="${y}" r="2.2" fill="#2589ff"/>`).join('');
}

/* per-frame motion — every speed derives from the shared simulation state */
function animFrame(dt) {
  const E = mimic.el; if (!E.pipe) return;
  const f = S.mode === 'running' ? dt : 0, v = S.v;
  const vp = v.haul * VIS, tp = v.track * VIS;
  AN.pipe += vp * f; AN.trk += tp * f; AN.melt += v.mainRpm * .9 * f; AN.coex += v.coexRpm * 1.6 * f; AN.water += v.sprayFlow * .9 * f;
  AN.screw += v.mainRpm * .35 * f; AN.screwC += v.coexRpm * .5 * f; AN.spinH += vp / 26 * 57.3 * f; AN.spinT += tp / 15 * 57.3 * f; AN.coil += v.coilRpm * 6 * f;
  const bp = `${AN.pipe.toFixed(1)}px 0`;
  E.pipe.style.backgroundPosition = `${bp},${bp},0 0`; E.mark.style.backgroundPosition = `${AN.pipe.toFixed(1)}px 6px`; E.ribbon.style.setProperty('--flow-x', (AN.pipe * .7).toFixed(1) + 'px');
  for (const fl of mimic.flows) fl.el.setAttribute('stroke-dashoffset', -(fl.kind === 'melt' ? AN.melt : fl.kind === 'coex' ? AN.coex : AN.water).toFixed(1));
  mimic.screws.main.setAttribute('patternTransform', `translate(${(AN.screw % 16).toFixed(1)} 0)`); mimic.screws.coex.setAttribute('patternTransform', `translate(${(AN.screwC % 12).toFixed(1)} 0)`);
  for (const s of mimic.spins) { const a = s.id[0] === 't' ? AN.spinT : s.id[0] === 'h' ? AN.spinH : 0; s.el.setAttribute('transform', `rotate(${(s.dir * a % 360).toFixed(1)})`); }
  const off = AN.trk * 1.014; E.beltU.setAttribute('stroke-dashoffset', off.toFixed(1)); E.beltL.setAttribute('stroke-dashoffset', (-off).toFixed(1));
  E.spin.setAttribute('transform', `rotate(${(AN.coil % 360).toFixed(1)} 190 118)`);
  /* cutter blade follows the real cutting cycle */
  const c = S.cut, prof = c.phase === 'idle' ? 0 : (c.p < .4 ? c.p / .4 : 1 - (c.p - .4) / .6);
  E.blade.setAttribute('transform', `translate(0 ${(24 * prof).toFixed(1)})`); E.sparks.style.opacity = c.phase === 'idle' ? 0 : clamp(1 - Math.abs(c.p - .42) / .1, 0, 1);
  /* tilting table */
  const t = S.tilt; let ang = 0, sl = 0;
  if (t.state === 'xfer') { const p = t.p; ang = 22 * (p < .3 ? p / .3 : p < .75 ? 1 : 1 - (p - .75) / .25); sl = p < .3 ? 0 : p < .75 ? (p - .3) / .45 * 110 : 110; }
  E.table.setAttribute('transform', `rotate(${ang.toFixed(1)} 24 156)`);
  E.piece.setAttribute('opacity', t.state === 'xfer' && t.p < .78 ? 1 : 0); E.piece.setAttribute('transform', `translate(${sl.toFixed(1)} 0)`);
  const a = ang * Math.PI / 180, px = 24 + (150 - 24) * Math.cos(a) - (160 - 156) * Math.sin(a), py = 156 + (150 - 24) * Math.sin(a) + (160 - 156) * Math.cos(a);
  E.cyl.setAttribute('x2', px.toFixed(1)); E.cyl.setAttribute('y2', py.toFixed(1)); E.rod.setAttribute('x2', px.toFixed(1)); E.rod.setAttribute('y2', py.toFixed(1));
}

/* slower refresh (≈4 Hz): colours, labels, bindings */
const LEDC = { running: '#2fd18f', warning: '#f5b441', fault: '#ff5d6e', stopped: '#6f86a0', paused: '#6f86a0' };
function mimicTick() {
  const E = mimic.el, v = S.v; if (!E.pipe) return;
  v.zones.forEach((z, i) => { E.bands[i].setAttribute('fill', heatColor(z)); E.zt[i].textContent = fmt(z, 0) + '°'; });
  E.hc.forEach(b => b.setAttribute('fill', heatColor(v.coexTemp))); E.hd.forEach(b => b.setAttribute('fill', heatColor(v.die)));
  E.dieGlow.setAttribute('opacity', clamp((v.die - 170) / 70, 0, 1) * .55);
  E.needle.setAttribute('transform', `rotate(${(-135 + clamp(Math.abs(v.vac), 0, 1) * 270).toFixed(0)} 90 40)`);
  const on = S.printer.printing; E.beam.classList.toggle('on', on); E.spot.classList.toggle('on', on); E.mark.classList.toggle('on', on);
  E.lcdA.textContent = S.printer.comm === 'ONLINE' ? (on ? 'PRINT ON' : 'READY') : 'COMM ERR'; E.lcdA.setAttribute('fill', S.printer.comm === 'ONLINE' ? '#6ae8b4' : '#ff9aa7');
  E.lcdB.textContent = batchCode();
  E.cutCnt.textContent = fmt(S.cut.count, 0); E.cutLen.textContent = fmt(S.sp.cutLength, 2) + ' m';
  E.pipe.classList.toggle('nostripe', v.coexRpm < 1);
  coilGeometry(); stackGeometry();
  const run = { ext: v.mainRpm > 1, coex: v.coexRpm > 1, vac: S.mode === 'running', spray: v.sprayFlow > 5 };
  MACH.forEach(m => { const el = $('#stn-' + m.id); if (!el) return; const st = mStatus(m.id); el.className = `stn st-${st}` + (S.mode === 'running' && (run[m.id] ?? v.haul > .3) ? ' run' : '') + (m.id === 'spray' && run.spray ? ' spray' : '') + (el.classList.contains('sel') ? ' sel' : ''); });
}

/* ───────────── data bindings: elements with data-b / data-bc / data-bw / data-st are refreshed ~4×/s ───────────── */
const ST = { running: 0, warning: 0, fault: 0, stopped: 0, paused: 0 };
const shiftInfo = () => { const s = currentShift(), n = new Date(); let el = (n.getHours() * 60 + n.getMinutes()) - s.from * 60; if (el < 0) el += 1440; const len = ((s.to - s.from + 24) % 24) * 60; return { s, el, rem: len - el, pct: clamp(el / len * 100, 0, 100) }; };
const hh = h => pad(h) + ':00';
const BF = {
  'k.speed': () => `${fmt(S.v.haul, 1)}<em>m/min</em>`, 'k.rpm': () => `${fmt(S.v.mainRpm, 0)}<em>RPM</em>`, 'k.load': () => `${fmt(S.v.mainLoad, 0)}<em>%</em>`,
  'k.len': () => `${fmt(rec().m, 0)}<em>m</em>`, 'k.cc': () => `${fmt(S.cut.count, 0)} · ${fmt(S.coil.done, 0)}`, 'k.alm': () => fmt(A.open.filter(a => !a.clearT).length, 0),
  'set.speed': () => `${fmt(S.sp.lineSpeed, 0)} m/min`,
  'o.total': () => fmt(MACH.length, 0), 'o.total.s': () => 'Extrusion Line 01', 'o.total.s2': () => 'stations',
  'o.run': () => fmt(ST.running, 0), 'o.run.s': () => `${fmt(ST.running / MACH.length * 100, 0)} % of line`, 'o.run.s2': () => S.mode.toUpperCase(),
  'o.warn': () => fmt(ST.warning, 0), 'o.warn.s': () => 'active warnings', 'o.warn.s2': () => '',
  'o.fault': () => fmt(ST.fault, 0), 'o.fault.s': () => 'critical faults', 'o.fault.s2': () => '',
  'o.speed': () => `${fmt(S.v.haul, 1)}<em>m/min</em>`, 'o.speed.s': () => `Setpoint ${fmt(S.sp.lineSpeed, 0)}`, 'o.speed.s2': () => `Ref ${fmt(S.v.ref, 1)}`,
  'o.prod': () => `${fmt(rec().m, 0)}<em>m</em>`, 'o.prod.s': () => `${fmt(rec().kg, 0)} kg`, 'o.prod.s2': () => `Target ${fmt(S.sp.shiftTargetM, 0)} m`,
  'o.energy': () => `${fmt(rec().kWh, 1)}<em>kWh</em>`, 'o.energy.s': () => `Power ${fmt(S.v.P, 1)} kW`, 'o.energy.s2': () => `${fmt(rec().kg > 1 ? rec().kWh / rec().kg : 0, 2)} kWh/kg`,
  'o.shift': () => `${shiftInfo().s.name.replace('Shift ', '')}<em>${hh(shiftInfo().s.from)}–${hh(shiftInfo().s.to)}</em>`, 'o.shift.s': () => `Elapsed ${Math.floor(shiftInfo().el / 60)}h ${pad(shiftInfo().el % 60)}m`, 'o.shift.s2': () => `${Math.floor(shiftInfo().rem / 60)}h ${pad(shiftInfo().rem % 60)}m left`,
  'o.health': () => `${fmt(healthPct(), 0)} %`, 'o.pct': () => `${fmt(rec().m / S.sp.shiftTargetM * 100, 0)} % of shift target`,
  'p.len': () => `${fmt(rec().m, 0)}<em>m</em>`, 'p.len.s': () => `Target ${fmt(S.sp.shiftTargetM, 0)} m`, 'p.len.s2': () => `${fmt(rec().m / S.sp.shiftTargetM * 100, 0)} %`,
  'p.kg': () => `${fmt(rec().kg, 0)}<em>kg</em>`, 'p.kg.s': () => `${fmt(CFG.product.kgPerM * 1000, 0)} g/m`, 'p.kg.s2': () => 'calculated',
  'p.cuts': () => fmt(rec().cuts, 0), 'p.cuts.s': () => `Length ${fmt(S.sp.cutLength, 1)} m`, 'p.cuts.s2': () => `Tilted ${fmt(rec().tilted, 0)}`,
  'p.coils': () => fmt(rec().coils, 0), 'p.coils.s': () => `Coil ${fmt(S.sp.coilLength, 0)} m`, 'p.coils.s2': () => `Now ${fmt(S.coil.len / S.sp.coilLength * 100, 0)} %`,
  'p.day': () => `${fmt(dayTotal('m'), 0)}<em>m</em>`, 'p.day.s': () => `${fmt(dayTotal('kg'), 0)} kg`, 'p.day.s2': () => 'today (all shifts)',
  'p.hr': () => `${fmt(S.hourly[11], 0)}<em>m</em>`, 'p.hr.s': () => `Target ${fmt(S.sp.shiftTargetM / 8, 0)} m/h`, 'p.hr.s2': () => `${hh(new Date().getHours())} hour`,
  'e.tot': () => `${fmt(rec().kWh, 1)}<em>kWh</em>`, 'e.tot.s': () => 'current shift', 'e.tot.s2': () => `Day ${fmt(dayTotal('kWh'), 0)}`,
  'e.pw': () => `${fmt(S.v.P, 1)}<em>kW</em>`, 'e.pw.s': () => 'line total', 'e.pw.s2': () => SIM_NOTE,
  'e.v': () => `${fmt(S.v.V, 0)}<em>V</em>`, 'e.v.s': () => '3-phase 50 Hz', 'e.v.s2': () => 'simulated',
  'e.i': () => `${fmt((S.v.I[0] + S.v.I[1] + S.v.I[2]) / 3, 0)}<em>A</em>`, 'e.i.s': () => 'average / phase', 'e.i.s2': () => '',
  'e.pf': () => `${fmt(S.v.pf, 2)}<em>PF</em>`, 'e.pf.s': () => 'overall', 'e.pf.s2': () => '',
  'e.kg': () => `${fmt(rec().kg > 1 ? rec().kWh / rec().kg : 0, 2)}<em>kWh/kg</em>`, 'e.kg.s': () => 'specific energy', 'e.kg.s2': () => 'shift',
  'e.vry': () => `${fmt(S.v.V, 0)} V`, 'e.vyb': () => `${fmt(S.v.V * .997, 0)} V`, 'e.vbr': () => `${fmt(S.v.V * 1.003, 0)} V`,
  'e.ir': () => `${fmt(S.v.I[0], 0)} A`, 'e.iy': () => `${fmt(S.v.I[1], 0)} A`, 'e.ib': () => `${fmt(S.v.I[2], 0)} A`,
  'e.kw': () => `${fmt(S.v.P, 1)} kW`, 'e.kva': () => `${fmt(S.v.P / S.v.pf, 1)} kVA`, 'e.kvar': () => `${fmt(Math.sqrt(Math.max(0, (S.v.P / S.v.pf) ** 2 - S.v.P ** 2)), 1)} kvar`
};
for (let i = 0; i < 5; i++) { BF['z.' + i] = () => fmt(S.v.zones[i], 0) + ' °C'; BF['zw.' + i] = () => clamp((S.v.zones[i] - 100) / 140 * 100, 0, 100); }
const BC = { 'o.warn': () => ST.warning ? 'wn' : '', 'o.fault': () => ST.fault ? 'er' : '', 'o.run': () => ST.running ? 'ok' : '' };
const healthPct = () => MACH.reduce((a, m) => { const s = mStatus(m.id); return a + (s === 'fault' ? 40 : s === 'warning' ? 75 : 100); }, 0) / MACH.length;

let curBinds = [], curSt = [];
function collectBinds() {
  const root = $('.page.active'); const set = new Set([...$$('[data-b],[data-bc],[data-bw]', root)]);
  curBinds = [...set]; curSt = $$('[data-st]', root);
}
function resolve(key) {
  if (BF[key]) return { f: BF[key] };
  const p = key.split('.');
  if (p[0] === 'rd') { const r = RD[p[1]][+p[2]]; return { f: r[1], c: r[2] }; }
  if (p[0] === 'px') { const r = PX[p[1]][+p[2]]; return { f: r[1] }; }
  return { f: () => '' };
}
function refreshBinds() {
  for (const m of MACH) ST[mStatus(m.id)]++;
  for (const el of curBinds) {
    if (el.dataset.b) { const r = el._r || (el._r = resolve(el.dataset.b)); const t = String(r.f()); if (el._t !== t) { el.innerHTML = t; el._t = t; } if (r.c) { const c = r.c(); if (el._c !== c) { el.className = c; el._c = c; } } }
    if (el.dataset.bw) { const w = BF[el.dataset.bw](); el.style.width = w.toFixed(0) + '%'; }
    if (el.dataset.bc) { const c = (BC[el.dataset.bc] || (() => ''))(); const base = el._base || (el._base = el.className); if (el._c2 !== c) { el.className = base + ' ' + c; el._c2 = c; } }
  }
  for (const el of curSt) { const s = mStatus(el.dataset.st); const k = 'chip st-' + s; if (el.className !== k) el.className = k; const t = STL[s]; if (el.textContent !== t) el.textContent = t; }
  $$('[data-led]').forEach(el => { const c = LEDC[mStatus(el.dataset.led)]; if (el._c !== c) { el.setAttribute('fill', c); el._c = c; } });
}
/* reset per-tick status counters (called before refresh) */
const resetST = () => { for (const k in ST) ST[k] = 0; };

/* ───────────── chart helpers (canvas, no libraries) ───────────── */
function prep(c) {
  if (!c) return null; const r = c.getBoundingClientRect(); if (r.width < 10) return null; const dpr = window.devicePixelRatio || 1;
  const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, r.width, r.height); return { g, w: r.width, h: r.height };
}
const FONT = '10px ui-monospace,Consolas,monospace';
function drawLine(id, series, o = {}) {
  const P = prep($('#' + id)); if (!P) return; const { g, w, h } = P, pad = { l: 40, r: 10, t: 10, b: 20 }, cw = w - pad.l - pad.r, ch = h - pad.t - pad.b;
  const all = series.flatMap(s => s.data); if (!all.length) return;
  let min = o.min ?? Math.min(...all), max = o.max ?? Math.max(...all); if (o.min === undefined) { const sp = Math.max(1e-6, max - min); min -= sp * .15 + .01; max += sp * .15 + .01; }
  g.font = FONT; g.lineWidth = 1;
  for (let i = 0; i < 5; i++) { const y = pad.t + ch * i / 4; g.strokeStyle = '#1a2f47'; g.beginPath(); g.moveTo(pad.l, y); g.lineTo(w - pad.r, y); g.stroke(); g.fillStyle = '#6f87a0'; g.textAlign = 'right'; g.fillText((max - (max - min) * i / 4).toFixed(o.dec ?? 0), pad.l - 5, y + 3); }
  g.textAlign = 'center'; g.fillStyle = '#6f87a0'; (o.x || ['-10m', '-5m', 'now']).forEach((l, i, a) => g.fillText(l, pad.l + cw * i / (a.length - 1), h - 5));
  series.forEach(s => {
    const n = s.data.length; if (n < 2) return; const pt = (v, i) => [pad.l + cw * i / (n - 1), pad.t + ch - clamp((v - min) / (max - min), 0, 1) * ch];
    g.beginPath(); s.data.forEach((v, i) => { const [x, y] = pt(v, i); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    if (s.fill) { const [lx] = pt(0, n - 1); g.lineTo(pad.l + cw, pad.t + ch); g.lineTo(pad.l, pad.t + ch); g.closePath(); const gr = g.createLinearGradient(0, pad.t, 0, pad.t + ch); gr.addColorStop(0, s.color + '55'); gr.addColorStop(1, s.color + '00'); g.fillStyle = gr; g.fill(); g.beginPath(); s.data.forEach((v, i) => { const [x, y] = pt(v, i); i ? g.lineTo(x, y) : g.moveTo(x, y); }); }
    g.strokeStyle = s.color; g.lineWidth = 2; g.stroke(); const [ex, ey] = pt(s.data[n - 1], n - 1); g.fillStyle = '#d8efff'; g.beginPath(); g.arc(ex, ey, 3, 0, 7); g.fill();
  });
  if (o.line !== undefined) { const y = pad.t + ch - clamp((o.line - min) / (max - min), 0, 1) * ch; g.setLineDash([5, 4]); g.strokeStyle = '#f5b441'; g.beginPath(); g.moveTo(pad.l, y); g.lineTo(w - pad.r, y); g.stroke(); g.setLineDash([]); }
}
function drawBars(id, groups, o = {}) {
  const P = prep($('#' + id)); if (!P) return; const { g, w, h } = P, pad = { l: 46, r: 10, t: 12, b: 22 }, cw = w - pad.l - pad.r, ch = h - pad.t - pad.b;
  const max = Math.max(o.line || 0, ...groups.flatMap(x => x.vals)) * 1.15 || 1; g.font = FONT;
  for (let i = 0; i < 5; i++) { const y = pad.t + ch * i / 4; g.strokeStyle = '#1a2f47'; g.beginPath(); g.moveTo(pad.l, y); g.lineTo(w - pad.r, y); g.stroke(); g.fillStyle = '#6f87a0'; g.textAlign = 'right'; g.fillText(fmt(max - max * i / 4, 0), pad.l - 5, y + 3); }
  const gw = cw / groups.length;
  groups.forEach((gr, i) => { const n = gr.vals.length, bw = Math.min(34, gw * .7 / n); gr.vals.forEach((v, j) => { const x = pad.l + gw * i + gw / 2 - n * bw / 2 + j * bw, bh = v / max * ch; g.fillStyle = (gr.colors || o.colors)[j]; g.fillRect(x + 1, pad.t + ch - bh, bw - 2, bh); });
    g.fillStyle = gr.hl ? '#9fd6ff' : '#6f87a0'; g.textAlign = 'center'; g.fillText(gr.label, pad.l + gw * i + gw / 2, h - 6); });
  if (o.line) { const y = pad.t + ch - o.line / max * ch; g.setLineDash([5, 4]); g.strokeStyle = '#f5b441'; g.beginPath(); g.moveTo(pad.l, y); g.lineTo(w - pad.r, y); g.stroke(); g.setLineDash([]); g.fillStyle = '#f5b441'; g.textAlign = 'right'; g.fillText('target', w - pad.r, y - 4); }
}
function drawCharts() {
  const pg = $('.page.active')?.id; if (!pg) return; const col = { b: '#3aa8ff', c: '#35d5e8', a: '#f5b441', g: '#2fd18f' };
  if (pg === 'page-overview') drawLine('chRate', [{ data: S.h10.map(x => x.rate), color: col.b, fill: true }], { dec: 1, x: ['-10 min', '-5 min', 'now'] });
  if (pg === 'page-process') {
    drawLine('chSpeed', [{ data: S.h2.map(x => x.speed), color: col.b, fill: true }], { dec: 1, min: 0, max: 70 });
    drawLine('chMelt', [{ data: S.h2.map(x => x.melt), color: col.a, fill: true }], { dec: 0, min: 150, max: 240 });
    drawLine('chVac', [{ data: S.h2.map(x => x.vac), color: col.c, fill: true }], { dec: 2, min: 0, max: 1 });
  }
  if (pg === 'page-production') {
    const n = new Date().getHours(), lab = Array.from({ length: 12 }, (_, i) => hh((n - 11 + i + 24) % 24));
    drawBars('chHour', S.hourly.map((v, i) => ({ label: lab[i].slice(0, 2), vals: [v], hl: i === 11 })), { colors: [col.b], line: S.sp.shiftTargetM / 8 });
    drawBars('chTva', CFG.shifts.map(s => ({ label: s.name, vals: [S.sp.shiftTargetM, S.shifts[s.id].m], hl: s.id === S.curShift })), { colors: ['#3a5470', col.b] });
  }
  if (pg === 'page-energy') drawLine('chPower', [{ data: S.h10.map(x => x.P), color: col.a, fill: true }], { dec: 0, x: ['-10 min', '-5 min', 'now'] });
}

/* ───────────── page templates ───────────── */
const stat = (lbl, k, extra = '') => `<article class="stat" data-bc="${k}"><div class="lbl"><span>${lbl}</span></div><div class="val"><strong data-b="${k}"></strong></div><div class="sub"><span data-b="${k}.s"></span><span data-b="${k}.s2"></span></div>${extra}</article>`;
const intro = (t, p, tag, cls = '') => `<div class="page-intro"><div><h2>${t}</h2><p>${p}</p></div><span class="tag ${cls}">${tag}</span></div>`;
const mini = m => `<button class="mtile" data-open-mimic="${m.id}"><div class="t"><span class="n">${pad(m.seq)}</span><span class="chip" data-st="${m.id}">—</span></div><h4>${m.name}</h4><div class="v" data-b="rd.${m.id}.0"></div></button>`;

function renderOverview() {
  $('#page-overview').innerHTML = `
    <div class="page-intro"><div><h2>Extrusion Line 01</h2><p>Operational snapshot · ${CFG.product.name}</p></div><span class="tag" data-b="o.pct"></span></div>
    <div class="grid g4" style="margin-bottom:.8rem">${stat('TOTAL MACHINES', 'o.total')}${stat('RUNNING', 'o.run')}${stat('WARNING', 'o.warn')}${stat('FAULT', 'o.fault')}</div>
    <div class="grid g4">${stat('LINE SPEED', 'o.speed')}${stat('TOTAL PRODUCTION · SHIFT', 'o.prod', '<div class="bar" style="margin-top:.5rem"><i data-bw="o.bar"></i></div>')}${stat('ENERGY CONSUMPTION · SHIFT', 'o.energy')}${stat('CURRENT SHIFT', 'o.shift')}</div>
    <div class="sec"><div><h3>Machine health summary</h3><p>11 process stations in line order · select one to open it on the mimic · overall health <b data-b="o.health"></b></p></div><span class="tag sim">${SIM_NOTE}</span></div>
    <div class="grid g6" style="grid-template-columns:repeat(auto-fill,minmax(10rem,1fr))">${MACH.map(mini).join('')}</div>
    <div class="two">
      <article class="panel"><div class="panel-head"><div><h3>Production rate trend</h3><p>Simulated output · last 10 minutes · m/min</p></div></div><div class="chart-wrap"><canvas id="chRate"></canvas></div></article>
      <article class="panel"><div class="panel-head"><div><h3>Recent alarms</h3><p>Latest simulated events</p></div><button class="btn sm" data-page-go="alarms">View all</button></div><div class="alist" id="alarmPreview"></div></article>
    </div>`;
  BF['o.bar'] = () => clamp(rec().m / S.sp.shiftTargetM * 100, 0, 100);
}
function renderAlarmPreview() {
  const list = [...A.open, ...A.hist].sort((a, b) => b.t0 - a.t0).slice(0, 6);
  const el = $('#alarmPreview'); if (el) el.innerHTML = list.length ? list.map(a => `<div class="arow"><i class="amark ${a.sev}"></i><div><strong>${esc(a.text)}</strong><small>${mname(a.m)} · ${hms(a.t0)} · ${a.sev.toUpperCase()}${a.event ? '' : a.clearT ? ' · returned to normal' : ' · active'}</small></div></div>`).join('') : '<div class="empty">No alarms or events yet.</div>';
  const n = A.open.filter(a => !a.ackT).length, nb = $('#navAlarmCount'); nb.textContent = n; nb.classList.toggle('zero', !n);
}

function renderProcess() {
  const card = m => `<article class="panel pcard"><div class="ph"><div><span class="n">${pad(m.seq)}</span><b>${m.name}</b></div><span class="chip" data-st="${m.id}"></span></div>
    ${m.id === 'ext' ? [0, 1, 2, 3, 4].map(i => `<div class="zrow"><span>Zone ${i + 1}</span><div class="bar"><i data-bw="zw.${i}"></i></div><b data-b="z.${i}"></b></div>`).join('') : ''}
    ${RD[m.id].filter(r => r[0] !== 'Status').map((r, i) => `<div class="prow"><span>${r[0]}</span><b data-b="rd.${m.id}.${i}"></b></div>`).join('')}
    ${(PX[m.id] || []).map((r, i) => `<div class="prow"><span>${r[0]}</span><b data-b="px.${m.id}.${i}"></b></div>`).join('')}</article>`;
  $('#page-process').innerHTML = intro('Process monitoring', 'Temperature, speed, load, pressure and status for every station.', 'SIMULATED · LIVE', 'sim') +
    `<div class="grid g3" style="margin-bottom:.8rem">
      <article class="panel"><div class="panel-head"><div><h3>Line speed</h3><p>m/min · last 5 min</p></div></div><div class="chart-wrap"><canvas id="chSpeed"></canvas></div></article>
      <article class="panel"><div class="panel-head"><div><h3>Melt temperature</h3><p>°C · last 5 min</p></div></div><div class="chart-wrap"><canvas id="chMelt"></canvas></div></article>
      <article class="panel"><div class="panel-head"><div><h3>Vacuum (absolute)</h3><p>bar · last 5 min</p></div></div><div class="chart-wrap"><canvas id="chVac"></canvas></div></article></div>
    <div class="grid g3">${MACH.map(card).join('')}</div>`;
}

function renderProduction() {
  $('#page-production').innerHTML = intro('Production monitoring', 'Shift, hourly and daily output with target comparison.', 'SIMULATED · SHIFT ' + S.curShift, 'sim') +
    `<div class="grid g4" style="margin-bottom:.8rem">${stat('SHIFT LENGTH', 'p.len')}${stat('PRODUCTION WEIGHT', 'p.kg')}${stat('CUT COUNT', 'p.cuts')}${stat('COIL COUNT', 'p.coils')}</div>
     <div class="grid g2"><article class="panel"><div class="panel-head"><div><h3>Hourly production</h3><p>Last 12 hours · metres · earlier hours are illustrative</p></div><span class="tag" data-b="p.hr.s"></span></div><div class="chart-wrap tall"><canvas id="chHour"></canvas></div></article>
     <article class="panel"><div class="panel-head"><div><h3>Target versus actual</h3><p>Per shift · metres</p></div></div><div class="chart-wrap tall"><canvas id="chTva"></canvas></div><div class="legend"><span><i style="background:#3a5470"></i>Target</span><span><i style="background:#3aa8ff"></i>Actual</span></div></article></div>
     <div class="grid g4" style="margin:.8rem 0">${stat('DAILY PRODUCTION', 'p.day')}${stat('THIS HOUR', 'p.hr')}</div>
     <article class="panel tpanel"><div class="thead"><h3>Shift-wise production</h3><span class="tag sim">${SIM_NOTE}</span></div><div class="tscroll" id="prodTable"></div></article>`;
}
function shiftRows() {
  return CFG.shifts.map(s => { const r = S.shifts[s.id], cur = s.id === S.curShift, order = CFG.shifts.findIndex(x => x.id === s.id), curO = CFG.shifts.findIndex(x => x.id === S.curShift);
    const status = cur ? 'CURRENT' : (r.totS > 0 || r.m > 0) ? 'COMPLETED' : order > curO ? 'UPCOMING' : 'NO DATA';
    return { s, r, status, ach: r.m / S.sp.shiftTargetM * 100, util: r.totS ? r.runS / r.totS * 100 : 0 }; });
}
function renderProdTable() {
  const el = $('#prodTable'); if (!el) return;
  el.innerHTML = `<table><thead><tr><th>SHIFT</th><th>TIME</th><th>STATUS</th><th class="num">LENGTH (m)</th><th class="num">TARGET (m)</th><th class="num">ACHIEVED</th><th class="num">WEIGHT (kg)</th><th class="num">CUTS</th><th class="num">COILS</th></tr></thead><tbody>${shiftRows().map(x => `<tr><td>${x.s.name}</td><td class="mono">${hh(x.s.from)}–${hh(x.s.to)}</td><td><span class="chip ${x.status === 'CURRENT' ? 'ok' : 'idle'}">${x.status}${x.r.illus ? ' · ILLUSTRATIVE' : ''}</span></td><td class="num">${fmt(x.r.m, 0)}</td><td class="num">${fmt(S.sp.shiftTargetM, 0)}</td><td class="num">${fmt(x.ach, 0)} %</td><td class="num">${fmt(x.r.kg, 0)}</td><td class="num">${fmt(x.r.cuts, 0)}</td><td class="num">${fmt(x.r.coils, 0)}</td></tr>`).join('')}
    <tr><td><b>Daily total</b></td><td class="mono">06:00–06:00</td><td></td><td class="num"><b>${fmt(dayTotal('m'), 0)}</b></td><td class="num">${fmt(S.sp.shiftTargetM * 3, 0)}</td><td class="num">${fmt(dayTotal('m') / (S.sp.shiftTargetM * 3) * 100, 0)} %</td><td class="num"><b>${fmt(dayTotal('kg'), 0)}</b></td><td class="num">${fmt(dayTotal('cuts'), 0)}</td><td class="num">${fmt(dayTotal('coils'), 0)}</td></tr></tbody></table>`;
}

function renderEnergy() {
  $('#page-energy').innerHTML = intro('Energy monitoring', 'Electrical overview of the simulated extrusion line.', 'SIMULATED METER VALUES', 'sim') +
    `<div class="grid g6" style="margin-bottom:.8rem">${stat('TOTAL ENERGY', 'e.tot')}${stat('CURRENT POWER', 'e.pw')}${stat('VOLTAGE', 'e.v')}${stat('CURRENT', 'e.i')}${stat('POWER FACTOR', 'e.pf')}${stat('ENERGY PER KG', 'e.kg')}</div>
     <div class="two"><article class="panel"><div class="panel-head"><div><h3>Energy trend</h3><p>Simulated line power · kW · last 10 minutes</p></div></div><div class="chart-wrap tall"><canvas id="chPower"></canvas></div></article>
     <article class="panel"><div class="panel-head"><div><h3>Electrical parameters</h3><p>Three-phase simulated readings</p></div></div>
       <div class="kv" style="grid-template-columns:repeat(3,1fr)">${[['V R-Y', 'e.vry'], ['V Y-B', 'e.vyb'], ['V B-R', 'e.vbr'], ['I R', 'e.ir'], ['I Y', 'e.iy'], ['I B', 'e.ib'], ['ACTIVE', 'e.kw'], ['APPARENT', 'e.kva'], ['REACTIVE', 'e.kvar']].map(([l, k]) => `<div><small>${l}</small><b data-b="${k}" style="font-size:.92rem"></b></div>`).join('')}</div></article></div>
     <article class="panel tpanel" style="margin-top:.8rem"><div class="thead"><h3>Machine-wise energy distribution</h3><span class="tag sim">${SIM_NOTE}</span></div><div class="tscroll" id="energyTable"></div></article>`;
}
function energyRows() {
  const keys = [...MACH.map(m => m.id), 'aux'], tot = keys.reduce((a, k) => a + S.eK[k], 0) || 1;
  return keys.map(k => ({ name: k === 'aux' ? 'AUXILIARIES (panel, air, lighting)' : mname(k), kW: S.pw[k], kWh: S.eK[k], pct: S.eK[k] / tot * 100 }));
}
function renderEnergyTable() {
  const el = $('#energyTable'); if (!el) return;
  el.innerHTML = `<table><thead><tr><th>MACHINE</th><th class="num">POWER (kW)</th><th class="num">ENERGY (kWh)</th><th class="num">SHARE</th><th style="width:30%">DISTRIBUTION</th></tr></thead><tbody>${energyRows().map(r => `<tr><td>${r.name}</td><td class="num">${fmt(r.kW, 1)}</td><td class="num">${fmt(r.kWh, 1)}</td><td class="num">${fmt(r.pct, 1)} %</td><td><div class="bar"><i style="width:${clamp(r.pct * 2.2, 0, 100)}%"></i></div></td></tr>`).join('')}</tbody></table>`;
}

/* ───────────── alarm management UI ───────────── */
const AF = { sev: 'all', m: 'all', q: '' };
const aState = a => a.event ? 'Event' : !a.clearT ? (a.ackT ? 'Active · acknowledged' : 'Active · unacknowledged') : (a.sev === 'critical' ? (a.ackT ? 'Cleared · awaiting reset' : 'Cleared · unacknowledged') : 'Cleared · unacknowledged');
const aFilter = a => (AF.sev === 'all' || a.sev === AF.sev) && (AF.m === 'all' || a.m === AF.m) && (!AF.q || (a.text + ' ' + mname(a.m) + ' ' + a.detail).toLowerCase().includes(AF.q.toLowerCase()));
function renderAlarmsPage() {
  const host = $('#page-alarms'); const keep = { q: $('#afQ')?.value };
  host.innerHTML = intro('Alarm management', 'Active alarms, acknowledgement, reset and history for the simulated line.', 'SIMULATED ALARMS', 'sim') + `
    <div class="grid g4" style="margin-bottom:.8rem">
      <article class="stat er"><div class="lbl"><span>CRITICAL · ACTIVE</span></div><div class="val"><strong id="acC">0</strong></div><div class="sub"><span>latched until reset</span></div></article>
      <article class="stat wn"><div class="lbl"><span>WARNING · ACTIVE</span></div><div class="val"><strong id="acW">0</strong></div><div class="sub"><span>clears when normal + acknowledged</span></div></article>
      <article class="stat"><div class="lbl"><span>UNACKNOWLEDGED</span></div><div class="val"><strong id="acU">0</strong></div><div class="sub"><span>awaiting operator</span></div></article>
      <article class="stat"><div class="lbl"><span>ALARMS THIS SESSION</span></div><div class="val"><strong id="acT">0</strong></div><div class="sub"><span id="acE"></span></div></article></div>
    <article class="panel tpanel"><div class="thead"><div class="filters">
        <select data-af="sev" aria-label="Severity"><option value="all">All severities</option><option value="critical">Critical</option><option value="warning">Warning</option><option value="info">Information</option></select>
        <select data-af="m" aria-label="Machine"><option value="all">All machines</option>${MACH.map(m => `<option value="${m.id}">${m.seq}. ${m.name}</option>`).join('')}<option value="sys">System</option></select>
        <input type="search" id="afQ" data-af="q" placeholder="Search alarms…" aria-label="Search alarms"></div>
      <div class="filters"><span class="row" style="display:flex;gap:.4rem"><select data-scen aria-label="Demo fault">${SCEN.map(s => `<option value="${s.k}">${s.label}</option>`).join('')}</select><button class="btn" data-inject>Inject demo fault</button><button class="btn" data-clearfaults>Clear faults</button></span><button class="btn" data-ackall>Acknowledge all</button><button class="btn" data-resetall>Reset cleared critical</button><button class="btn pri" data-csv="alarms">Export CSV</button></div></div>
      <div class="tscroll"><table><thead><tr><th>TIME</th><th>PRIORITY</th><th>MACHINE</th><th>DESCRIPTION</th><th>STATE</th><th class="num">COUNT</th><th>ACTION</th></tr></thead><tbody id="alarmActive"></tbody></table></div></article>
    <article class="panel tpanel" style="margin-top:.8rem"><div class="thead"><div><h3>Alarm history &amp; event log</h3><p style="font-size:.7rem;color:var(--muted)">Latest first · this browser session only (not stored)</p></div></div>
      <div class="tscroll"><table><thead><tr><th>RAISED</th><th>PRIORITY</th><th>MACHINE</th><th>DESCRIPTION</th><th>ACKNOWLEDGED</th><th>CLOSED</th><th>CLOSED BY</th></tr></thead><tbody id="alarmHist"></tbody></table></div></article>`;
  $$('[data-af]', host).forEach(el => { const k = el.dataset.af; el.value = k === 'q' ? (keep.q || AF.q) : AF[k]; });
  fillAlarmTables();
}
function fillAlarmTables() {
  if (!$('#alarmActive')) return;
  const act = A.open.filter(aFilter), hist = A.hist.filter(aFilter).slice(0, 120);
  $('#alarmActive').innerHTML = act.length ? act.map(a => `<tr class="${a.ackT ? '' : 'unack'}"><td class="mono">${hms(a.t0)}</td><td><span class="sev ${a.sev}">${a.sev.toUpperCase()}</span></td><td>${mname(a.m)}</td><td><b style="color:#e3eef9">${esc(a.text)}</b><br><small style="color:var(--dim)">${esc(a.detail)}</small></td><td>${aState(a)}</td><td class="num">${a.count}</td><td><button class="btn sm" data-ack="${a.n}" ${a.ackT ? 'disabled' : ''}>Acknowledge</button> ${a.sev === 'critical' ? `<button class="btn sm dng" data-reset="${a.n}" ${a.clearT ? '' : 'disabled'} title="${a.clearT ? 'Reset latched alarm' : 'Condition still active — cannot reset'}">Reset</button>` : ''}</td></tr>`).join('') : '<tr><td colspan="7"><div class="empty">No active alarms match the filter.</div></td></tr>';
  $('#alarmHist').innerHTML = hist.length ? hist.map(a => `<tr><td class="mono">${dstr(a.t0).slice(5)} ${hms(a.t0)}</td><td><span class="sev ${a.sev}">${a.sev.toUpperCase()}</span></td><td>${mname(a.m)}</td><td>${esc(a.text)}${a.detail ? `<br><small style="color:var(--dim)">${esc(a.detail)}</small>` : ''}</td><td class="mono">${a.ackT ? hms(a.ackT) : '—'}</td><td class="mono">${a.closeT ? hms(a.closeT) : '—'}</td><td>${esc(a.closeBy || '')}</td></tr>`).join('') : '<tr><td colspan="7"><div class="empty">No history entries match the filter.</div></td></tr>';
  const real = [...A.open, ...A.hist].filter(a => !a.event);
  $('#acC').textContent = A.open.filter(a => a.sev === 'critical' && !a.clearT).length; $('#acW').textContent = A.open.filter(a => a.sev === 'warning' && !a.clearT).length;
  $('#acU').textContent = A.open.filter(a => !a.ackT).length; $('#acT').textContent = real.length; $('#acE').textContent = `${A.hist.filter(a => a.event).length} events logged`;
}
function alarmsCsv() {
  return [['Raised', 'Priority', 'Machine', 'Description', 'Detail', 'State', 'Acknowledged', 'Closed', 'Closed by', 'Count', 'Data'],
    ...[...A.open, ...A.hist].filter(aFilter).map(a => [`${dstr(a.t0)} ${hms(a.t0)}`, a.sev, mname(a.m), a.text, a.detail, a.closeT ? 'Closed' : aState(a), a.ackT ? hms(a.ackT) : '', a.closeT ? hms(a.closeT) : '', a.closeBy || '', a.count, SIM_NOTE])];
}

/* ───────────── reports ───────────── */
let RT = 'production';
const RPT = {
  production: { name: 'Production report', f() {
    const n = new Date().getHours(); return { cols: ['Hour', 'Length (m)', 'Weight (kg)', 'Hourly target (m)', 'Achieved %'], num: [1, 2, 3, 4],
      rows: S.hourly.map((v, i) => [hh((n - 11 + i + 24) % 24) + (i < 11 ? ' (illustrative)' : ' (live)'), fmt(v, 0), fmt(v * CFG.product.kgPerM, 0), fmt(S.sp.shiftTargetM / 8, 0), fmt(v / (S.sp.shiftTargetM / 8) * 100, 0)]) }; } },
  shift: { name: 'Shift report', f() { return { cols: ['Shift', 'Status', 'Length (m)', 'Weight (kg)', 'Cuts', 'Coils', 'Energy (kWh)', 'kWh/kg', 'Line run %', 'Alarms'], num: [2, 3, 4, 5, 6, 7, 8, 9],
      rows: shiftRows().map(x => [x.s.name, x.status, fmt(x.r.m, 0), fmt(x.r.kg, 0), x.r.cuts, x.r.coils, fmt(x.r.kWh, 1), fmt(x.r.kg > 1 ? x.r.kWh / x.r.kg : 0, 2), fmt(x.util, 0), x.r.alarms]) }; } },
  energy: { name: 'Energy report', f() { const r = energyRows(); return { cols: ['Machine', 'Power now (kW)', 'Energy (kWh)', 'Share %'], num: [1, 2, 3],
      rows: [...r.map(x => [x.name, fmt(x.kW, 1), fmt(x.kWh, 1), fmt(x.pct, 1)]), ['TOTAL', fmt(S.v.P, 1), fmt(r.reduce((a, x) => a + x.kWh, 0), 1), '100.0']] }; } },
  alarm: { name: 'Alarm report', f() { const all = [...A.open, ...A.hist].filter(a => !a.event); return { cols: ['Machine', 'Critical', 'Warning', 'Open now', 'Acknowledged'], num: [1, 2, 3, 4],
      rows: [...MACH.map(m => { const l = all.filter(a => a.m === m.id); return [`${m.seq}. ${m.name}`, l.filter(a => a.sev === 'critical').length, l.filter(a => a.sev === 'warning').length, A.open.filter(a => a.m === m.id).length, l.filter(a => a.ackT).length]; }),
        ['TOTAL', all.filter(a => a.sev === 'critical').length, all.filter(a => a.sev === 'warning').length, A.open.length, all.filter(a => a.ackT).length]] }; } },
  util: { name: 'Machine utilization', f() { return { cols: ['Machine', 'Running %', 'Warning %', 'Fault %', 'Stopped/paused %', 'Running time'], num: [1, 2, 3, 4, 5],
      rows: MACH.map(m => { const u = S.util[m.id], t = u.run + u.warn + u.fault + u.stop || 1; return [`${m.seq}. ${m.name}`, fmt(u.run / t * 100, 1), fmt(u.warn / t * 100, 1), fmt(u.fault / t * 100, 1), fmt(u.stop / t * 100, 1), dur(u.run)]; }) }; } },
  daily: { name: 'Daily summary', f() { const R = dayTotal, all = [...A.open, ...A.hist].filter(a => !a.event); const run = CFG.shifts.reduce((a, s) => a + S.shifts[s.id].runS, 0), tot = CFG.shifts.reduce((a, s) => a + S.shifts[s.id].totS, 0) || 1;
    return { cols: ['Item', 'Value'], num: [], rows: [['Date', dstr(new Date())], ['Line', CFG.line.name], ['Product', CFG.product.name], ['Total length', fmt(R('m'), 0) + ' m'], ['Production weight', fmt(R('kg'), 0) + ' kg'], ['Cut pieces', fmt(R('cuts'), 0)], ['Transferred products', fmt(R('tilted'), 0)], ['Coils completed', fmt(R('coils'), 0)], ['Energy', fmt(R('kWh'), 1) + ' kWh'], ['Specific energy', fmt(R('kg') > 1 ? R('kWh') / R('kg') : 0, 2) + ' kWh/kg'], ['Alarms raised', all.length], ['Line availability (running)', fmt(run / tot * 100, 1) + ' %'], ['Data status', SIM_NOTE + ' — not actual production']] }; } }
};
function renderReports() {
  $('#page-reports').innerHTML = intro('Reports centre', 'Generated live from the simulation. Export to CSV or print.', 'SIMULATED REPORTS', 'sim') + `
    <div class="seg" id="rptTabs" style="margin-bottom:.8rem">${Object.entries(RPT).map(([k, r]) => `<button data-rpt="${k}" class="${k === RT ? 'on' : ''}">${r.name}</button>`).join('')}</div>
    <article class="panel tpanel"><div class="thead"><div><h3 id="rptTitle"></h3><p style="font-size:.7rem;color:var(--muted)">${CFG.line.name} · ${SIM_NOTE}</p></div><div class="filters"><button class="btn pri" data-csv="report">Export CSV</button><button class="btn" data-print>Print</button></div></div><div class="tscroll" id="rptBody"></div></article>
    <div class="rpt-note"><b>About these reports:</b> figures are produced by the browser simulation and reset when the page is reloaded or the simulation is reset. Nothing is stored permanently. CSV files are created on your device only when you press Export.</div>`;
  fillReport();
}
function fillReport() {
  const r = RPT[RT].f(); $('#rptTitle').textContent = RPT[RT].name;
  $('#rptBody').innerHTML = `<table><thead><tr>${r.cols.map((c, i) => `<th class="${r.num.includes(i) ? 'num' : ''}">${c}</th>`).join('')}</tr></thead><tbody>${r.rows.map(row => `<tr>${row.map((c, i) => `<td class="${r.num.includes(i) ? 'num' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
function csvDownload(name, rows) {
  const t = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const u = URL.createObjectURL(new Blob(['\ufeff' + t], { type: 'text/csv;charset=utf-8' })), a = document.createElement('a');
  a.href = u; a.download = `RMTECH-SIMULATED-${name}-${dstr(new Date())}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 800);
}

/* ───────────── machine management ───────────── */
function renderMachines() {
  $('#page-machines').innerHTML = intro('Machine management', 'Station inventory and status. Built from one configuration list so more machines and lines can be added.', 'SIMULATED ASSETS', 'sim') + `
    <article class="panel tpanel"><div class="thead"><h3>${CFG.line.name} · ${MACH.length} stations</h3><span class="tag sim">CONNECTION: SIMULATED</span></div><div class="tscroll" id="machTable"></div></article>
    <div class="grid g2" style="margin-top:.8rem">
      <article class="panel"><div class="panel-head"><div><h3>Production lines</h3><p>Prepared for multi-line plants</p></div></div>
        <div class="lines"><div class="line-slot on"><b>Line 01</b>Extrusion · ${MACH.length} stations · simulated</div>${[2, 3, 4].map(n => `<div class="line-slot"><b>Line ${pad(n)}</b>Not configured</div>`).join('')}</div>
        <p style="margin-top:.8rem;font-size:.74rem;color:var(--muted);line-height:1.6">The interface is generated from configuration objects, so it is designed to scale from <b style="color:#cfe4f6">1 to 5, 10, 25 and 50 machines</b>. Only Line 01 exists in this demonstration.</p></article>
      <article class="panel"><div class="panel-head"><div><h3>Future data path</h3><p>Architecture reference · not connected in this demo</p></div></div>
        <div class="chain"><div><b>HMI / PLC</b>machine</div><i>→</i><div><b>MQTT</b>broker</div><i>→</i><div><b>Node-RED</b>flows</div><i>→</i><div><b>InfluxDB</b>history</div><i>→</i><div><b>Grafana</b>or custom SCADA</div></div>
        <p style="margin-top:.8rem;font-size:.74rem;color:var(--muted);line-height:1.6">This static demo contains no PLC, MQTT, database or server connection. Values come from the in-browser simulation only.</p></article></div>`;
}
function fillMachTable() {
  const el = $('#machTable'); if (!el) return;
  el.innerHTML = `<table><thead><tr><th>#</th><th>ID</th><th>MACHINE</th><th>STATUS</th><th class="num">RUNNING TIME</th><th class="num">AVAILABILITY</th><th class="num">OPEN ALARMS</th><th class="num">POWER (kW)</th><th>DATA SOURCE</th></tr></thead><tbody>${MACH.map(m => { const u = S.util[m.id], t = u.run + u.warn + u.fault + u.stop || 1, s = mStatus(m.id);
    return `<tr><td class="mono">${pad(m.seq)}</td><td class="mono">L01-${m.id.toUpperCase()}</td><td><b style="color:#e3eef9">${m.name}</b></td><td><span class="chip st-${s}">${STL[s]}</span></td><td class="num">${dur(u.run)}</td><td class="num">${fmt((u.run + u.warn) / t * 100, 1)} %</td><td class="num">${A.open.filter(a => a.m === m.id).length}</td><td class="num">${fmt(S.pw[m.id], 1)}</td><td class="mono">SIMULATION</td></tr>`; }).join('')}</tbody></table>`;
}

/* ───────────── controls, navigation, main loop ───────────── */
let toastT = 0;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3200); }

function inject(k) {
  const sc = SCEN.find(s => s.k === k); if (!sc) return;
  if (S.mode !== 'running') { toast('Start or resume the simulation first.'); return; }
  S.dist[k].t = sc.dur; logEvent('sys', 'Demo fault injected: ' + sc.label); toast('Demo fault injected: ' + sc.label);
}
function simCmd(c) {
  if (c === 'start' && S.mode === 'stopped') { S.mode = 'running'; logEvent('sys', 'Simulation started'); }
  else if (c === 'pause' && S.mode === 'running') { S.mode = 'paused'; logEvent('sys', 'Simulation paused'); }
  else if (c === 'resume' && S.mode === 'paused') { S.mode = 'running'; logEvent('sys', 'Simulation resumed'); }
  else if (c === 'reset') {
    const sp = S.sp; S = newState(sp); S.mode = 'stopped'; A.open = []; A.hist = []; A.timers = {}; A.ver++; AN.lastR = -1; AN.lastStack = -1;
    logEvent('sys', 'Simulation reset — counters cleared, line stopped'); toast('Simulation reset. Press Start to run.');
  }
  uiTick();
}

const TITLES = { overview: 'Plant Overview', mimic: 'Extrusion Line Mimic', process: 'Process Monitoring', production: 'Production Monitoring', energy: 'Energy Monitoring', alarms: 'Alarm Management', reports: 'Reports Centre', machines: 'Machine Management' };
function go(page, fromHash) {
  if (!TITLES[page]) page = 'overview';
  $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + page));
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  $('#pageTitle').textContent = TITLES[page]; $('#sidebar').classList.remove('open');
  if (!fromHash && location.hash !== '#' + page) history.replaceState(null, '', '#' + page);
  if (page === 'alarms') renderAlarmsPage();
  if (page === 'reports') fillReport(); if (page === 'machines') fillMachTable(); if (page === 'production') renderProdTable(); if (page === 'energy') renderEnergyTable();
  collectBinds(); uiTick(); setTimeout(() => { drawCharts(); markActiveStation(); }, 40);
  window.scrollTo(0, 0);
}

function uiTick() {
  resetST(); refreshBinds();
  if ($('#page-mimic').classList.contains('active')) mimicTick();
  if (A.ver !== uiTick.av) { uiTick.av = A.ver; renderAlarmPreview(); if ($('#page-alarms').classList.contains('active')) fillAlarmTables(); }
  $$('[data-sim]').forEach(b => { const c = b.dataset.sim; b.disabled = (c === 'start' && S.mode !== 'stopped') || (c === 'pause' && S.mode !== 'running') || (c === 'resume' && S.mode !== 'paused'); });
  const ls = $('#liveStatus'), lt = $('#liveText'), txt = `SIMULATED · ${S.mode.toUpperCase()}`; if (lt.textContent !== txt) { lt.textContent = txt; ls.className = 'live-status ' + S.mode; }
}
uiTick.av = -1;

function slowTick() {
  $('#clock').textContent = hms(new Date());
  const now = new Date();
  if (now.getHours() !== S.hourKey) { S.hourKey = now.getHours(); S.hourly.shift(); S.hourly.push(0); }
  const cs = currentShift(now);
  if (cs.id !== S.curShift) { S.curShift = cs.id; if (cs.id === 'A') CFG.shifts.forEach(s => S.shifts[s.id] = zeroRec()); S.shifts[cs.id] = zeroRec(); S.targetHit = false; logEvent('sys', `${cs.name} started`); }
  if (S.mode === 'running' && AUTO && !S.warm) {
    S.autoT -= 1;
    if (S.autoT <= 0) {
      S.autoT = 50 + Math.random() * 60;
      if (A.open.length < 3) { const free = SCEN.filter(s => S.dist[s.k].t <= 0 && S.dist[s.k].lvl < .05), tot = free.reduce((a, s) => a + s.w, 0); let r = Math.random() * tot; const pick = free.find(s => (r -= s.w) <= 0) || free[0]; if (pick) inject(pick.k); }
    }
  }
  const pg = $('.page.active').id;
  drawCharts();
  if (pg === 'page-production') renderProdTable(); else if (pg === 'page-energy') renderEnergyTable(); else if (pg === 'page-reports') fillReport(); else if (pg === 'page-machines') fillMachTable();
}

let last = performance.now(), a4 = 0, a1 = 0;
function frame(now) {
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  if (S.mode !== 'paused') step(dt);
  animFrame(dt);
  a4 += dt; if (a4 >= .25) { a4 = 0; uiTick(); }
  a1 += dt; if (a1 >= 1) { a1 = 0; slowTick(); }
  requestAnimationFrame(frame);
}
/* keep the simulation alive in background tabs (rAF is paused there) */
setInterval(() => { if (document.hidden && S.mode !== 'paused') { for (let i = 0; i < 4; i++) step(.25); slowTick(); } }, 1000);

/* ───────────── events ───────────── */
document.addEventListener('click', e => {
  const t = e.target.closest('button,[data-page]'); if (!t) return; const d = t.dataset;
  if (d.page) return go(d.page);
  if (d.sim) return simCmd(d.sim);
  if (d.pageGo) return go(d.pageGo);
  if (d.openMimic) { go('mimic'); return setTimeout(() => gotoStation(d.openMimic), 80); }
  if (d.scroll) return mimic.el.scroller.scrollBy({ left: +d.scroll * 700 * mimic.z, behavior: 'smooth' });
  if (d.zoom) return setZoom(d.zoom === 'fit' ? (mimic.el.scroller.clientWidth - 4) / TRACK_W : mimic.z * (d.zoom === '+' ? 1.15 : 1 / 1.15));
  if (d.gotoStn) return gotoStation(d.gotoStn);
  if (t.hasAttribute('data-inject')) return inject(t.closest('.row,.filters').querySelector('[data-scen]').value);
  if (t.hasAttribute('data-clearfaults')) { for (const k in S.dist) S.dist[k].t = 0; return toast('Injected faults cleared — conditions will return to normal.'); }
  if (d.ack) { const a = A.open.find(x => x.n === +d.ack); if (a) ackAlarm(a); return uiTick(); }
  if (d.reset) { const a = A.open.find(x => x.n === +d.reset); if (a && !resetAlarm(a)) toast('Condition still active — alarm cannot be reset yet.'); return uiTick(); }
  if (t.hasAttribute('data-ackall')) { const n = A.open.filter(a => !a.ackT); n.forEach(ackAlarm); toast(n.length ? `${n.length} alarm(s) acknowledged. Active critical alarms stay latched until reset.` : 'Nothing to acknowledge.'); return uiTick(); }
  if (t.hasAttribute('data-resetall')) { const n = A.open.filter(a => a.sev === 'critical' && a.clearT); n.forEach(resetAlarm); toast(n.length ? `${n.length} critical alarm(s) reset.` : 'No cleared critical alarms to reset. Active conditions cannot be reset.'); return uiTick(); }
  if (d.csv === 'alarms') return csvDownload('alarms', alarmsCsv());
  if (d.csv === 'report') { const r = RPT[RT].f(); return csvDownload(RT, [[RPT[RT].name + ' — ' + SIM_NOTE], r.cols, ...r.rows]); }
  if (t.hasAttribute('data-print')) return window.print();
  if (d.rpt) { RT = d.rpt; $$('#rptTabs button').forEach(b => b.classList.toggle('on', b.dataset.rpt === RT)); return fillReport(); }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'setSpeed') S.sp.lineSpeed = +t.value;
  else if (t.id === 'setCut') S.sp.cutLength = +t.value;
  else if (t.id === 'setCoil') S.sp.coilLength = clamp(+t.value || 200, CFG.limits.coil[0], CFG.limits.coil[1]);
  else if (t.id === 'autoEvt') AUTO = t.checked;
  else if (t.dataset.af) { AF[t.dataset.af] = t.value; fillAlarmTables(); }
});
$('#menuBtn').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
window.addEventListener('hashchange', () => go(location.hash.slice(1), true));
window.addEventListener('resize', () => setTimeout(drawCharts, 80));

/* ───────────── init ───────────── */
function seedHistory() {
  const rnd = mulberry(20260);
  for (let i = 0; i < 11; i++) S.hourly[i] = 2520 * (.9 + .12 * rnd());
  S.hourly[11] *= Math.min(1, Math.max(.05, new Date().getMinutes() / 40));
  const curO = CFG.shifts.findIndex(s => s.id === S.curShift), early = S.curShift === 'C' && new Date().getHours() < 6;
  CFG.shifts.forEach((s, i) => { if (i < curO && !early) { const m = S.sp.shiftTargetM * (.93 + .06 * rnd()), kg = m * CFG.product.kgPerM;
    S.shifts[s.id] = { m, kg, cuts: Math.floor(m / 6), tilted: Math.floor(m / 6), coils: Math.floor(m / 200), kWh: kg * .236 * (.97 + .06 * rnd()), runS: 28800 * .94, totS: 28800, alarms: 1 + Math.floor(rnd() * 4), illus: true }; } });
}
function init() {
  S = newState(); A.mute = true; S.warm = true;
  for (let i = 0; i < CFG.warmupSec; i++) step(1);
  S.warm = false; A.mute = false; S.cut.count = rec().cuts; S.tilt.count = rec().tilted; S.coil.done = rec().coils;
  seedHistory(); A.open = []; A.hist = []; A.timers = {}; A.ver++;
  logEvent('sys', 'Simulation session started — demo data only');
  renderOverview(); renderMimic(); renderProcess(); renderProduction(); renderEnergy(); renderAlarmsPage(); renderReports(); renderMachines();
  go(TITLES[location.hash.slice(1)] ? location.hash.slice(1) : 'overview', true);
  slowTick(); requestAnimationFrame(t => { last = t; requestAnimationFrame(frame); });
}
window.__rmtech = { get S() { return S; }, A, step, inject, simCmd, go, SCEN, MACH };
init();
})();
