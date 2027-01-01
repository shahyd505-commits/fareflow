/* FareFlow — ride earnings tracker. Works offline from localStorage; cloud.js syncs it to the driver's account. */
(() => {
'use strict';

const KEY = 'fareflow.v1';
const COLORS = ['#1f7a4d', '#2b5fa8', '#8a4fb3', '#c07a12', '#2a8c8c', '#a83a5a'];
// The ride apps drivers can choose from. Drivers switch them on or off; they cannot add new ones.
const RIDE_APPS = [
  { id: 'avas', name: 'Avas Ride', color: '#1f7a4d' },
  { id: 'nala', name: 'Nala Taxi', color: '#2b5fa8' },
  { id: 'salhi', name: 'Salhi Ride', color: '#c07a12' },
  { id: 'quick', name: 'Quick MV', color: '#8a4fb3' },
  { id: 'eeezap', name: 'Eeezap', color: '#2a8c8c' },
  { id: 'gaadiya', name: 'Gaadiya App', color: '#a83a5a' },
  { id: 'goride', name: 'GoRide', color: '#d0533b' },
  { id: 'random', name: 'Random Rides', color: '#6b7a86' }, // rides outside the apps
];
// Trips paid by the hour. Not a ride app: it never shows in the app list, only as its own kind of trip.
const HOURLY = { id: 'hourly', name: 'Hourly trip', color: '#b07d1a' };
const norm = n => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const CAT_COLOR = '#b3412e';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const ROUTES = ['Malé × Malé', 'Malé × PH 1', 'Malé × PH 2', 'Malé × T 1', 'Malé × T 2', 'Malé × T 3',
  'PH 1 × T 1', 'PH 1 × T 2', 'PH 1 × T 3', 'PH 2 × T 1', 'PH 2 × T 2', 'PH 2 × T 3', 'PH 1 × PH 2'];
const THEMES = [
  { id: 'lagoon', name: 'Lagoon', c: ['#0f3d3e', '#e8b04b', '#f3f1ea'] },
  { id: 'ocean', name: 'Ocean', c: ['#1d4e89', '#f2a541', '#edf2f7'] },
  { id: 'coral', name: 'Coral', c: ['#8c2f39', '#f4a259', '#faf0eb'] },
  { id: 'palm', name: 'Palm', c: ['#2d5a27', '#d9b44a', '#eef3e8'] },
  { id: 'lavender', name: 'Lavender', c: ['#4b3f8c', '#f0b35a', '#f2f0f8'] },
  { id: 'night', name: 'Night', c: ['#1c5455', '#e8b04b', '#111518'] },
];
const defaults = () => ({
  entries: [],
  apps: RIDE_APPS.slice(0, 2).map(a => ({ ...a })),
  oldApps: [],     // apps from before the fixed list, kept only to name old entries
  cats: [
    { id: 'fuel', name: 'Fuel' },
    { id: 'maint', name: 'Maintenance' },
    { id: 'sub', name: 'App subscription' },
    { id: 'clean', name: 'Car cleaning' },
  ],
  routes: ROUTES.map((n, i) => ({ id: 'r' + (i + 1), name: n })),
  weekStart: 0,
  theme: 'lagoon',
  goals: { day: 0, week: 0, month: 0 },
  billing: {},     // bills.js: last receipt (R) and invoice (I) numbers, and the bank account shown on unpaid bills
  shifts: [],      // finished shifts: { id, date (work day = day it started), start, end, breaks } in ms
  trips: [],       // logged with the Start and End buttons (trips.js), waiting for a fare
  spots: [],       // places the driver corrected: { p, lat, lng }
  online: null,    // active shift: { id, date, start, breaks }
  lastBackup: null,
});

let S;
try { S = Object.assign(defaults(), JSON.parse(localStorage.getItem(KEY) || '{}')); }
catch { S = defaults(); }
// Keep S.apps to the fixed list (in its order), mapping any older custom names onto it.
function normalizeApps() {
  const on = new Set(), old = [...(S.oldApps || [])];
  (Array.isArray(S.apps) ? S.apps : []).forEach(a => {
    const hit = RIDE_APPS.find(r => r.id === a.id || norm(r.name) === norm(a.name));
    if (hit) on.add(hit.id); else if (a && a.id && !old.some(o => o.id === a.id)) old.push({ id: a.id, name: a.name, color: a.color });
  });
  if (!on.size) { on.add('avas'); on.add('nala'); }
  if (!S.seen?.random) { on.add('random'); S.seen = { ...(S.seen || {}), random: 1 }; } // switch the new option on once
  S.apps = RIDE_APPS.filter(r => on.has(r.id)).map(r => ({ ...r }));
  S.oldApps = old;
  // Bonuses now have their own box: turn the old "Bonus" route into bonus entries and drop the chip.
  const bonusRoutes = (S.routes || []).filter(r => norm(r.name) === 'bonus').map(r => r.id);
  if (bonusRoutes.length) {
    S.entries.forEach(e => { if (e.type === 'income' && bonusRoutes.includes(e.route)) { delete e.route; e.bonus = true; } });
    S.routes = S.routes.filter(r => !bonusRoutes.includes(r.id));
  }
}
normalizeApps();
const persist = () => localStorage.setItem(KEY, JSON.stringify(S));
const save = () => { persist(); window.FFCloud?.changed(); };

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mvr = n => (n < 0 ? '−' : '') + 'MVR ' + fmt(Math.abs(n));
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => iso(new Date());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const appById = id => id === HOURLY.id ? HOURLY : S.apps.find(a => a.id === id) || RIDE_APPS.find(a => a.id === id) || S.oldApps?.find(a => a.id === id);
const catById = id => S.cats.find(c => c.id === id);
const appName = id => appById(id)?.name || (id ? 'Removed app' : 'Shared');
const catName = id => catById(id)?.name || 'Other';
const routeName = id => S.routes.find(r => r.id === id)?.name || '';
const tripsOf = e => e.type !== 'income' || e.bonus ? 0 : (e.trips || 1);
const isHourly = e => e.app === HOURLY.id;
const notHourly = a => a.filter(e => !isHourly(e));
const onRoutes = a => a.filter(e => !isHourly(e) && !e.bonus); // bonuses have no route: route lists show them on a line of their own
const bonusCount = n => `${n} bonus${n === 1 ? '' : 'es'}`;
const isFare = e => e.type === 'income' && !e.bonus && !isHourly(e); // a regular fare: what "average fare" is made of
// Hourly trips run from a start to an end clock time ("22:30"). An end before the start is the next day.
const minsBetween = (a, b) => { const m = t => { const [h, n] = t.split(':').map(Number); return h * 60 + n; }; return a && b ? (m(b) - m(a) + 1440) % 1440 : 0; };
const clock = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`; };
const spanText = e => e.start && e.end ? `${clock(e.start)} – ${clock(e.end)}` : ''; // empty for older entries, saved with only a duration
const hhmm = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const overnight = e => !!e.start && !!e.end && e.end < e.start;
const hourlyText = e => `${dur(e.mins * 60000)} × ${fmt(e.rate)}/h`;
const tripText = (e, none) => (e.preorder ? 'Pre-order · ' : '') + (e.bonus ? 'Bonus' : isHourly(e) ? hourlyText(e) : routeName(e.route) || none);
// Pre-order trips come from a ride app or Random Rides, so they also count under that app and route.
function preStats(inc) {
  const all = inc.filter(e => e.preorder), t = all.filter(e => !e.bonus);
  return { n: t.length, I: sumOf(all), B: sumOf(all.filter(e => e.bonus)), avg: t.length ? sumOf(t) / t.length : 0 };
}
function hourlyStats(inc) {
  const all = inc.filter(isHourly), t = all.filter(e => !e.bonus), mins = t.reduce((x, e) => x + e.mins, 0);
  return { n: t.length, mins, I: sumOf(all), B: sumOf(all.filter(e => e.bonus)), perHour: mins ? sumOf(t) / (mins / 60) : 0 };
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const nice = d => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 1800);
}

// ---------- theme ----------
function applyTheme() {
  const t = THEMES.find(x => x.id === S.theme) || THEMES[0];
  document.documentElement.dataset.theme = t.id;
  document.querySelector('meta[name=theme-color]').content = t.c[2];
  window.FFTrips?.look();
}
applyTheme();

// ---------- shifts (Online / Offline) ----------
// A shift can cross midnight. Everything logged while online belongs to the day the shift started.
// The "work day" is the day the current (or just-finished) shift started.
function workDay() {
  if (S.online) return S.online.date;
  const last = S.shifts[S.shifts.length - 1];
  if (last && Date.now() - last.end < 6 * 3600000) return last.date;
  return today();
}
// When an entry happened, in ms. ts is when it was logged, which only says when it happened if that was
// on its own day, or after midnight in the same shift. Logged later for a past date: 0 (time not known),
// except for hourly trips, which carry their own start time.
function happenedAt(e) {
  if (e.trip && (!e.start || e.start === hhmm(e.trip.s))) return e.trip.s; // logged with the Start button
  const [h, m] = (e.start || '').split(':'), t = new Date(e.ts);
  if (e.start) { t.setHours(+h, +m, 0, 0); if (t > e.ts) t.setDate(t.getDate() - 1); }
  const k = iso(t);
  if (e.ts > 1e12 && (k === e.date || (e.shift && k === iso(addDays(parse(e.date), 1))))) return +t;
  return e.start ? parse(e.date).setHours(+h, +m, 0, 0) : 0;
}
const byTime = (a, b) => (happenedAt(b) || b.ts) - (happenedAt(a) || a.ts) || b.ts - a.ts; // newest first
const hm = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dur = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${pad(m % 60)}m` : `${m}m`; };
const shiftsOn = (lo, hi) => [...S.shifts, ...(S.online ? [{ ...S.online, end: null }] : [])].filter(x => x.date >= lo && x.date <= hi);
// Breaks pause the online time: shift.breaks = [{ s, e }], and the one still running has no e.
const breaksOf = x => (x.breaks || []).map(b => ({ s: Math.max(b.s, x.start), e: Math.min(b.e || Date.now(), x.end || Date.now()) })).filter(b => b.e > b.s);
const shiftMs = x => (x.end || Date.now()) - x.start - spanMs(breaksOf(x));
const onBreak = () => S.online?.breaks?.find(b => !b.e);
// The parts of a shift between its breaks.
function workSpans(x) {
  const out = []; let s = x.start;
  breaksOf(x).forEach(b => { if (b.s > s) out.push({ s, e: b.s }); s = Math.max(s, b.e); });
  const e = x.end || Date.now(); if (e > s) out.push({ s, e });
  return out;
}
const breakText = a => `${a.length} break${a.length === 1 ? '' : 's'} · ${dur(spanMs(a))}`;
function endBreak(at) {
  const b = onBreak(); if (!b) return;
  b.e = Math.max(at, b.s);
  if (b.e - b.s < 30000) S.online.breaks = S.online.breaks.filter(x => x !== b); // tapped by mistake
}
// A trip started with the Start button during a break: the driver is working again.
function tripStarted(t) {
  const b = onBreak(); if (!b || t.s < b.s) return;
  endBreak(t.s); toast('Break ended when your trip started');
}
function drawShiftBtn() {
  const b = $('#shiftBtn'); if (!b) return;
  const br = onBreak();
  b.classList.toggle('on', !!S.online && !br); b.classList.toggle('brk', !!br); b.classList.toggle('off', !S.online);
  b.querySelector('span').textContent = br ? `Break · ${dur(Date.now() - br.s)}` : S.online ? `Online · ${dur(shiftMs(S.online))}` : 'Offline';
  tickCycle();
  window.FFTrips?.shiftTab();
}
function goOnline(msg) {
  S.online = { id: uid(), date: today(), start: Date.now() };
  save(); toast(msg || 'You are online. Trips count toward ' + nice(parse(S.online.date)));
}
function drawShift() {
  drawShiftBtn();
  if ($('#view-home').classList.contains('active')) renderHome();
  if ($('#view-calendar').classList.contains('active')) renderCalendar();
}

// ---------- ride cycle sheet: offline reminder, break and resume, end of shift ----------
// Every version closes with #remindLater, which is also what the Android app's back button taps.
const CAR = '<path d="M5 17h14M3 13l2-5.5A2 2 0 0 1 6.9 6h10.2a2 2 0 0 1 1.9 1.5L21 13v4a1 1 0 0 1-1 1h-1.5a1 1 0 0 1-1-1v-1h-11v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>';
const CUP = '<path d="M5 9h12v6a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5zM17 10h1.5a2.5 2.5 0 0 1 0 5H17M9 3v2.5M13 3v2.5"/>';
const STOP = '<path d="M12 3v9M6.3 6.8a8 8 0 1 0 11.4 0"/>';
const tabStays = () => window.FareFlowAndroid?.tripTab && S.trips.some(t => !t.e) ? ' The floating trip buttons stay until your trip ends.' : '';
const CYCLE = {
  offline: { icon: CAR, title: 'You are offline', text: () => 'Turn on your ride cycle so every fare until you go offline counts toward this shift, even after midnight.',
    btns: [['primary', 'remindGo', 'Go online']], close: 'Not now' },
  online: { icon: CAR, title: 'You are online', text: () => `${dur(shiftMs(S.online))} online since ${hm(S.online.start)}.${breaksOf(S.online).length ? ` ${breakText(breaksOf(S.online))}.` : ''}`,
    btns: [['primary amber', 'breakGo', 'Take a break'], ['danger', 'shiftEnd', 'End shift']], close: 'Close' },
  break: { icon: CUP, cls: 'amber', title: 'You are on a break', text: () => `${dur(Date.now() - onBreak().s)} so far, since ${hm(onBreak().s)}. Your online time is paused.${tabStays()}`,
    btns: [['primary', 'breakEnd', 'Resume shift'], ['danger', 'shiftEnd', 'End shift']], close: 'Close' },
  end: { icon: STOP, cls: 'red', title: 'End this shift?', text: () => 'You will go offline. You can’t reopen a shift after it ends.' + tabStays(), body: endFacts,
    btns: [['primary red', 'shiftEndYes', 'Yes, end shift']], close: 'No, keep it going' },
};
function endFacts() {
  const o = S.online, br = breaksOf(o), list = S.entries.filter(e => e.shift === o.id), n = list.reduce((t, e) => t + tripsOf(e), 0);
  return `<div class="facts">${kv('Started', hm(o.start))}${kv('Online time', dur(shiftMs(o)))}${br.length ? kv('Breaks', `${dur(spanMs(br))} <em>${br.length}×</em>`) : ''}${kv('Trips', n)}${kv('Income', 'MVR ' + fmt(sumOf(list.filter(e => e.type === 'income'))))}</div>`;
}
let cycle = null; // the version on screen
function openCycle(k) {
  const c = CYCLE[k]; cycle = k; closePop();
  $('#remind .box').innerHTML = `<div class="big ${c.cls || ''}"><svg viewBox="0 0 24 24">${c.icon}</svg></div><h2 id="remindT">${c.title}</h2><p id="remindP">${c.text()}</p>${c.body ? c.body() : ''}`
    + c.btns.map(([cls, id, label]) => `<button class="${cls}" id="${id}" type="button">${label}</button>`).join('')
    + `<button class="ghost" id="remindLater" type="button">${c.close}</button>`;
  $('#remind').hidden = false;
}
const closeCycle = () => { $('#remind').hidden = true; cycle = null; };
// Keep the minutes right while it is open, and close it if another phone changed the shift meanwhile.
function tickCycle() {
  if (!cycle) return;
  const now = !S.online ? 'offline' : onBreak() ? 'break' : 'online';
  if (cycle !== now && !(cycle === 'end' && S.online)) return closeCycle();
  $('#remindP').textContent = CYCLE[cycle].text();
}
const CYCLE_DO = {
  remindGo() { if (S.online) return; goOnline(); drawShiftBtn(); resetForm(); anchor = parse(workDay()); refresh(); },
  breakGo() { if (!S.online || onBreak()) return; S.online.breaks = [...(S.online.breaks || []), { s: Date.now() }]; save(); toast('Break started. Your online time is paused.'); drawShift(); },
  breakEnd() { const b = onBreak(); if (!b) return; const ms = Date.now() - b.s; endBreak(Date.now()); save(); toast(`Back online · ${dur(ms)} break`); drawShift(); },
  shiftEndYes() {
    if (!S.online) return;
    const end = Date.now(); endBreak(end);
    const x = { ...S.online, end };
    S.shifts.push(x); S.online = null; save(); toast('Shift ended · ' + dur(shiftMs(x)) + ' online');
    resetForm(); anchor = parse(workDay()); drawShift();
  },
};
$('#remind').onclick = ev => {
  if (ev.target.closest('.bg, #remindLater')) return closeCycle();
  const id = ev.target.closest('button')?.id;
  if (id === 'shiftEnd') return openCycle('end');
  if (CYCLE_DO[id]) { closeCycle(); CYCLE_DO[id](); }
};
$('#shiftBtn').onclick = () => {
  if (S.online) return openCycle(onBreak() ? 'break' : 'online');
  goOnline(); resetForm(); anchor = parse(workDay()); drawShift();
};
setInterval(drawShiftBtn, 30000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') drawShiftBtn(); });

// ---------- navigation ----------
function show(v) {
  closePop(); $('#report').hidden = true;
  $$('.view').forEach(x => x.classList.toggle('active', x.id === 'view-' + v));
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const [sub, title] = {
    home: [hello, 'FareFlow'], add: ['Log a fare or cost', $('#editId').value ? 'Edit entry' : 'New entry'],
    history: ['Every fare and cost', 'History'], settings: ['Make it yours', 'Settings'], calendar: ['Daily totals', 'Calendar'],
  }[v];
  $('#topSub').textContent = sub; $('#topTitle').textContent = title;
  if (v === 'home') renderHome();
  if (v === 'history') renderHistory();
  if (v === 'calendar') renderCalendar();
  if (v === 'settings') renderSettings();
  $('main').scrollTop = 0;
}
$$('.tabs button').forEach(b => b.onclick = () => { if (b.dataset.v === 'add') resetForm(); show(b.dataset.v); });

// ---------- period ----------
let period = 'day', anchor = new Date();
function range() {
  const a = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  if (period === 'day') return [a, a];
  if (period === 'week') {
    const back = (a.getDay() - S.weekStart + 7) % 7;
    const s = addDays(a, -back); return [s, addDays(s, 6)];
  }
  return [new Date(a.getFullYear(), a.getMonth(), 1), new Date(a.getFullYear(), a.getMonth() + 1, 0)];
}
function periodLabel([s, e]) {
  const t = today();
  if (period === 'day' && S.online && iso(s) === S.online.date) return 'This shift';
  if (period === 'day') return iso(s) === t ? 'Today' : iso(s) === iso(addDays(new Date(), -1)) ? 'Yesterday' : nice(s);
  if (period === 'week') return `${s.getDate()} ${MONTHS[s.getMonth()]} – ${e.getDate()} ${MONTHS[e.getMonth()]}`;
  return `${['January','February','March','April','May','June','July','August','September','October','November','December'][s.getMonth()]} ${s.getFullYear()}`;
}
$$('#periodSeg button').forEach(b => b.onclick = () => {
  period = b.dataset.p; anchor = parse(workDay());
  $$('#periodSeg button').forEach(x => x.classList.toggle('on', x === b)); renderHome();
});
function shift(dir) {
  if (period === 'day') anchor = addDays(anchor, dir);
  else if (period === 'week') anchor = addDays(anchor, 7 * dir);
  else anchor = new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
  renderHome();
}
$('#prevP').onclick = () => shift(-1);
$('#nextP').onclick = () => shift(1);

// ---------- summary ----------
const sumOf = a => a.reduce((t, e) => t + e.amount, 0);
const inRange = (lo, hi) => S.entries.filter(e => e.date >= lo && e.date <= hi);
const netOf = list => list.reduce((t, e) => t + (e.type === 'income' ? e.amount : -e.amount), 0);
const CAT_COLORS = ['#e4572e', '#f2a541', '#7b6cf6', '#2bb3a3', '#e05297', '#4f8fe8', '#9aa53b'];
const svgI = d => `<svg viewBox="0 0 24 24">${d}</svg>`;
const ICONS = {
  trip: svgI('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  margin: svgI('<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>'),
  route: svgI('<circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H16a3.5 3.5 0 0 0 0-7H8a3.5 3.5 0 0 1 0-7h7.5"/>'),
  booked: svgI('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M9 15.5l2 2 4-4"/>'),
  clock: svgI('<path d="M12 2v3M5 12H2M22 12h-3"/><circle cx="12" cy="13" r="7"/><path d="M12 10v3h2.5"/>'),
  gift: svgI('<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8S10.8 3 8 3a2.5 2.5 0 0 0 0 5h8a2.5 2.5 0 0 0 0-5c-2.8 0-4 5-4 5z"/>'),
  star: svgI('<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>'),
};

function prevRange([s, e]) {
  if (period === 'day') { const p = addDays(s, -1); return [p, p]; }
  if (period === 'week') return [addDays(s, -7), addDays(e, -7)];
  return [new Date(s.getFullYear(), s.getMonth() - 1, 1), new Date(s.getFullYear(), s.getMonth(), 0)];
}
function chartDays([s, e]) {
  const out = [];
  if (period === 'day') for (let i = 6; i >= 0; i--) out.push(addDays(s, -i));
  else for (let d = new Date(s); d <= e; d = addDays(d, 1)) out.push(new Date(d));
  return out;
}

function renderHome() {
  const r = range(), lo = iso(r[0]), hi = iso(r[1]);
  $('#periodLabel').textContent = periodLabel(r);
  const list = inRange(lo, hi);
  const inc = list.filter(e => e.type === 'income'), exp = list.filter(e => e.type === 'expense');
  const I = sumOf(inc), E = sumOf(exp), N = I - E;
  const trips = inc.reduce((t, e) => t + tripsOf(e), 0);
  $('#netTotal').textContent = (N < 0 ? '−' : '') + fmt(Math.abs(N));
  $('#incTotal').textContent = fmt(I);
  $('#expTotal').textContent = fmt(E);
  $('#tripTotal').textContent = trips;

  // change vs the previous period
  const pr = prevRange(r), pN = netOf(inRange(iso(pr[0]), iso(pr[1])));
  const d = N - pN, vs = { day: 'vs day before', week: 'vs last week', month: 'vs last month' }[period];
  $('#netDelta').className = 'delta ' + (d >= 0 ? 'up' : 'down');
  $('#netDelta').innerHTML = list.length || pN ? `<b>${d >= 0 ? '▲' : '▼'} ${fmt(Math.abs(d))}</b> ${vs}` : '';

  // goal ring
  const goal = +(S.goals?.[period]) || 0, ring = $('#goalRing');
  if (goal > 0) {
    const p = Math.min(I / goal, 1), C = 2 * Math.PI * 32;
    ring.className = 'ring';
    ring.innerHTML = `<svg viewBox="0 0 76 76"><circle cx="38" cy="38" r="32" stroke="rgba(255,255,255,.15)" stroke-width="7"/>
      ${p > 0 ? '' : '<!--'}<circle cx="38" cy="38" r="32" stroke="var(--brand2)" stroke-width="7" stroke-dasharray="${(p * C).toFixed(1)} ${C.toFixed(1)}"/>${p > 0 ? '' : '-->'}</svg>
      <span class="t"><b>${Math.round(I / goal * 100)}%</b><small>of goal</small></span>`;
    ring.setAttribute('aria-label', `${Math.round(I / goal * 100)}% of ${fmt(goal)} income goal`);
  } else { ring.className = 'ring unset'; ring.textContent = '+ Set goal'; }

  // daily income chart
  const days = chartDays(r), t = today();
  const byDay = {};
  S.entries.forEach(e => { if (e.type === 'income') byDay[e.date] = (byDay[e.date] || 0) + e.amount; });
  const vals = days.map(x => byDay[iso(x)] || 0), max = Math.max(...vals, 1);
  const many = days.length > 7;
  $('#chart').innerHTML = days.map((x, i) => {
    const k = iso(x), lab = many ? (x.getDate() === 1 || x.getDate() % 7 === 1 ? x.getDate() : '') : DAYS[x.getDay()].charAt(0);
    const cls = k === t ? 'cur' : k > t ? 'fut' : (period === 'day' && k === lo ? 'sel' : '');
    return `<button type="button" class="col ${cls}" data-day="${k}" aria-label="${nice(x)}"><i class="b" style="height:${Math.max(vals[i] / max * 100, 4).toFixed(1)}%"></i><span class="x">${lab}</span></button>`;
  }).join('');
  $$('#chart .col').forEach(c => c.onclick = () => dayBubble(c));
  if (popFor && !document.contains(popFor)) closePop();

  // shift hours for this period
  const sh = shiftsOn(lo, hi), ms = sh.reduce((t, x) => t + shiftMs(x), 0), hrs = ms / 3600000, brk = sh.flatMap(breaksOf);
  const brkInfo = brk.length ? `<span><i class="brk"></i>${breakText(brk)}</span>` : '';
  const si = $('#shiftInfo');
  if (sh.length && period === 'day') {
    si.hidden = false;
    si.innerHTML = sh.map(x => `<span><i class="${x.end ? '' : 'live'}"></i>${hm(x.start)} → ${x.end ? hm(x.end) + (iso(new Date(x.end)) !== x.date ? ' <em>next day</em>' : '') : 'now'}</span>`).join('') + brkInfo + `<b>${dur(ms)} online</b>`;
  } else if (sh.length) { si.hidden = false; si.innerHTML = `<span><i></i>${sh.length} shift${sh.length > 1 ? 's' : ''}</span>${brkInfo}<b>${dur(ms)} online</b>`; }
  else si.hidden = true;

  // bento tiles
  const { avg: fareAvg, B } = stats(lo, hi), bonusN = inc.filter(e => e.bonus).length;
  const rt = {};
  onRoutes(inc).forEach(e => { const k = routeName(e.route) || 'No route chosen'; rt[k] = rt[k] || [0, 0, routeName(e.route) ? e.route : '']; rt[k][0] += tripsOf(e); rt[k][1] += e.amount; });
  const rr = Object.entries(rt).sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]);
  let best = ['–', 'no fares yet'];
  if (period === 'day') {
    const wk = inRange(iso(addDays(r[0], -6)), lo); const wn = netOf(wk);
    best = [(wn < 0 ? '−' : '') + fmt(Math.abs(wn)), 'net, last 7 days'];
  } else {
    const dn = {}; list.forEach(e => dn[e.date] = (dn[e.date] || 0) + (e.type === 'income' ? e.amount : -e.amount));
    const top = Object.entries(dn).sort((a, b) => b[1] - a[1])[0];
    if (top) best = [fmt(top[1]), 'best day · ' + nice(parse(top[0]))];
  }
  const tile = (c, ic, v, l, tip) => `<div class="tile ${c}" data-tip="${tip}" role="button" tabindex="0"><span class="ti">${ICONS[ic]}</span><b>${v}</b><small>${l}</small></div>`;
  $('#bento').innerHTML =
    tile('c1', 'trip', fareAvg ? fmt(fareAvg) : '–', 'avg per trip', 'avg') +
    tile('c2', 'margin', I ? Math.round(N / I * 100) + '%' : '–', 'profit margin', 'margin') +
    tile('c3', 'route', rr.length ? esc(rr[0][0]) : '–', rr.length ? `top route · ${rr[0][1][0]} trip${rr[0][1][0] > 1 ? 's' : ''}` : 'top route', 'routes') +
    (hrs >= 0.1 ? tile('c4', 'clock', fmt(stats(lo, hi).perH), `per hour · ${dur(ms)} online`, 'hours') : tile('c4', 'star', best[0], esc(best[1]), 'best')) +
    tile('c5', 'gift', fmt(B), bonusN ? `total bonus · ${bonusN} bonus${bonusN > 1 ? 'es' : ''} · ${pct(B, I)}% of income` : 'total bonus', 'bonus');

  drawProductivity(lo, hi);

  // per app: income and trips only (expenses are not split by app)
  const ids = [...new Set([...S.apps.map(a => a.id), ...notHourly(inc).map(e => e.app).filter(Boolean)])];
  const rows = ids.map(id => {
    const ai = sumOf(inc.filter(e => e.app === id));
    const tr = inc.filter(e => e.app === id).reduce((t, e) => t + tripsOf(e), 0);
    return { id, ai, tr, color: appById(id)?.color || '#888' };
  }).filter(x => x.ai || appById(x.id)).sort((a, b) => b.ai - a.ai);
  const split = I ? `<div class="split">${rows.filter(x => x.ai).map(x => `<i style="width:${(x.ai / I * 100).toFixed(1)}%;background:${x.color}"></i>`).join('')}</div>` : '';
  $('#perApp').innerHTML = split + rows.map(x => `<div class="appRow" data-tip="app" data-arg="${esc(x.id)}" role="button" tabindex="0"><span class="av" style="background:${x.color}">${esc(appName(x.id).charAt(0).toUpperCase())}</span>
    <span class="mid"><b>${esc(appName(x.id))}</b><small>${x.tr} trip${x.tr === 1 ? '' : 's'} · ${x.tr ? 'avg ' + fmt(x.ai / x.tr) : 'no trips'}</small></span>
    <span class="r"><b class="pos">${fmt(x.ai)}</b><small>${I ? Math.round(x.ai / I * 100) + '%' : '–'} of income</small></span></div>`).join('');

  // hourly trips: own card, only when there are some
  const hr = hourlyStats(inc);
  $('#hourlySect').hidden = !hr.I;
  $('#hourlyCard').innerHTML = hr.I ? `<div class="appRow" data-tip="hourly" role="button" tabindex="0"><span class="av" style="background:${HOURLY.color}">${ICONS.clock}</span>
    <span class="mid"><b>${hr.n} trip${hr.n === 1 ? '' : 's'}</b><small>${hr.mins ? `${dur(hr.mins * 60000)} · ${fmt(hr.perHour)} per hour` : 'bonus only'}</small></span>
    <span class="r"><b class="pos">${fmt(hr.I)}</b><small>${Math.round(hr.I / I * 100)}% of income</small></span></div>` : '';

  // pre-order trips: same idea
  const po = preStats(inc);
  $('#preSect').hidden = !po.I;
  $('#preCard').innerHTML = po.I ? `<div class="appRow" data-tip="preorder" role="button" tabindex="0"><span class="av" style="background:#7a5cc0">${ICONS.booked}</span>
    <span class="mid"><b>${po.n} trip${po.n === 1 ? '' : 's'}</b><small>${po.n ? `avg ${fmt(po.avg)}` : 'bonus only'}</small></span>
    <span class="r"><b class="pos">${fmt(po.I)}</b><small>${Math.round(po.I / I * 100)}% of income</small></span></div>` : '';

  // per route
  const topTrips = rr[0]?.[1][0] || 1;
  const bonusRow = bonusN ? `<div class="routeRow" data-tip="bonus" role="button" tabindex="0"><div class="t"><span>Bonuses</span><span><span class="muted">${bonusCount(bonusN)} · </span><b>${fmt(B)}</b></span></div></div>` : '';
  $('#perRoute').innerHTML = rr.length || bonusN ? rr.slice(0, 6).map(([n, [c, v, rid]]) => `<div class="routeRow" data-tip="route" data-arg="${esc(rid)}" role="button" tabindex="0"><div class="t"><span>${esc(n)}</span><span><span class="muted">${c} trip${c > 1 ? 's' : ''} · </span><b>${fmt(v)}</b></span></div>
    <div class="bar"><i style="width:${(c / topTrips * 100).toFixed(1)}%"></i></div></div>`).join('') + bonusRow : '<div class="emptyMini">No trips in this period.</div>';

  // per category donut
  const cats = {};
  exp.forEach(e => cats[e.cat] = (cats[e.cat] || 0) + e.amount);
  const cr = Object.entries(cats).sort((a, b) => b[1] - a[1]);
  if (cr.length) {
    const C = 2 * Math.PI * 40; let off = 0;
    const arcs = cr.map(([c, v], i) => {
      const len = v / E * C, gap = cr.length > 1 ? Math.min(2, len / 2) : 0;
      const a = `<circle cx="52" cy="52" r="40" stroke="${CAT_COLORS[i % CAT_COLORS.length]}" stroke-width="13" stroke-dasharray="${(len - gap).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"/>`;
      off += len; return a;
    }).join('');
    $('#perCat').innerHTML = `<div class="donutWrap"><div class="donut"><svg viewBox="0 0 104 104"><circle cx="52" cy="52" r="40" stroke="var(--seg)" stroke-width="13"/>${arcs}</svg>
      <span class="t"><b>${short(E)}</b><small>spent</small></span></div>
      <div class="legend">${cr.map(([c, v], i) => `<div data-tip="cat" data-arg="${esc(c)}" role="button" tabindex="0"><i class="dot" style="background:${CAT_COLORS[i % CAT_COLORS.length]}"></i><span>${esc(catName(c))}</span><b>${fmt(v)}</b><em>${Math.round(v / E * 100)}%</em></div>`).join('')}</div></div>`;
  } else $('#perCat').innerHTML = '<div class="emptyMini">No expenses in this period.</div>';

  const recent = [...list].sort((a, b) => b.date.localeCompare(a.date) || byTime(a, b)).slice(0, 8);
  $('#periodList').innerHTML = list.length ? listHtml(recent, period !== 'day') : '<div class="empty">Nothing logged yet.<br>Tap <b>+</b> to record a fare or an expense.</div>';
}
$('#seeAll').onclick = () => show('history');
function openGoalSettings() {
  closePop(); show('settings');
  const f = $('#fold-goals'); if (f) f.open = true;
  setTimeout(() => $('.goals')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
}
$('#goalRing').onclick = () => {
  const goal = +(S.goals?.[period]) || 0;
  if (!goal) return openGoalSettings();
  goalBubble($('#goalRing'), goal);
};

// ---------- floating bubbles (goal ring, chart bars) ----------
let popFor = null;
function closePop() { $('#pop').hidden = true; popFor = null; $$('#chart .col.tap').forEach(c => c.classList.remove('tap')); }
function openPop(anchor, html) {
  if (popFor === anchor) return closePop();
  closePop();
  const pop = $('#pop'); pop.innerHTML = html + '<i class="arr"></i>'; pop.hidden = false; popFor = anchor; popAt = Date.now();
  const a = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  const cx = a.left + a.width / 2, left = Math.min(Math.max(10, cx - w / 2), innerWidth - w - 10);
  const below = a.top - h - 12 < 70; // not enough room above (under the header): show below
  pop.style.left = left + 'px';
  pop.style.top = (below ? a.bottom + 10 : a.top - h - 10) + 'px';
  pop.classList.toggle('below', below);
  pop.querySelector('.arr').style.left = Math.min(Math.max(14, cx - left), w - 14) + 'px';
}
document.addEventListener('click', ev => { if (popFor && !ev.target.closest('#pop') && !popFor.contains(ev.target)) closePop(); }, true);
// Close when the driver scrolls (but not for the small scroll that can happen while the tap lands).
let popAt = 0;
$('main').addEventListener('scroll', () => popFor && Date.now() - popAt > 350 && closePop(), { passive: true });
window.addEventListener('resize', () => popFor && closePop());

const incomeOn = (lo, hi) => inRange(lo, hi).filter(e => e.type === 'income');
function goalBubble(anchor, goal) {
  const r = range(), pr = prevRange(r);
  const cur = incomeOn(iso(r[0]), iso(r[1])), prev = incomeOn(iso(pr[0]), iso(pr[1]));
  const I = sumOf(cur), P = sumOf(prev), diff = I - P;
  const word = { day: 'Daily', week: 'Weekly', month: 'Monthly' }[period];
  const nowL = { day: 'Today', week: 'This week', month: 'This month' }[period], prevL = { day: 'Yesterday', week: 'Last week', month: 'Last month' }[period];
  const isNow = iso(r[0]) <= today() && today() <= iso(r[1]);
  const row = (label, v, n) => { const p = Math.round(v / goal * 100);
    return `<div class="gRow"><div class="gTop"><span>${label}</span><b>${fmt(v)}</b><em class="${p >= 100 ? 'pos' : ''}">${p}%</em></div>
      <div class="gBar"><i style="width:${Math.min(p, 100)}%"></i></div><small>${n} trip${n === 1 ? '' : 's'}${p >= 100 ? ' · goal reached' : ` · ${fmt(goal - v)} short`}</small></div>`; };
  const tripsN = l => l.reduce((t, e) => t + tripsOf(e), 0);
  const verdict = !I && !P ? 'No fares yet in either period.'
    : diff === 0 ? `Same as ${prevL.toLowerCase()}.`
    : `<b class="${diff > 0 ? 'pos' : 'neg'}">${diff > 0 ? '▲' : '▼'} ${fmt(Math.abs(diff))}</b> ${diff > 0 ? 'more' : 'less'} than ${prevL.toLowerCase()}`;
  openPop(anchor, `<div class="pHead"><b>${word} goal</b><span>MVR ${fmt(goal)}</span></div>
    ${row(isNow ? nowL : periodLabel(r), I, tripsN(cur))}
    ${row(isNow ? prevL : periodLabel(pr), P, tripsN(prev))}
    <p class="pFoot">${verdict}</p>
    <button type="button" class="pLink" id="popEditGoal">Change goal</button>`);
  $('#popEditGoal').onclick = openGoalSettings;
}
function dayBubble(col) {
  const k = col.dataset.day, list = inRange(k, k);
  const inc = list.filter(e => e.type === 'income'), I = sumOf(inc), X = sumOf(list.filter(e => e.type === 'expense')), n = inc.reduce((t, e) => t + tripsOf(e), 0);
  const label = k === today() ? 'Today' : k === iso(addDays(new Date(), -1)) ? 'Yesterday' : nice(parse(k));
  openPop(col, `<div class="pDay"><small>${label}</small><b>MVR ${fmt(I)}</b><span>${n} trip${n === 1 ? '' : 's'}${X ? ` · ${fmt(X)} spent` : ''}</span></div>`);
  col.classList.add('tap');
}

// ---------- dashboard bubbles: tap any number for the story behind it ----------
// Everything compares the selected period with the one before it.
function stats(lo, hi) {
  const list = inRange(lo, hi), inc = list.filter(e => e.type === 'income'), exp = list.filter(e => e.type === 'expense');
  const I = sumOf(inc), E = sumOf(exp), trips = inc.reduce((t, e) => t + tripsOf(e), 0);
  const ms = shiftsOn(lo, hi).reduce((t, x) => t + shiftMs(x), 0);
  const days = new Set(inc.map(e => e.date)).size, hrs = ms / 3600000;
  // per hour: only days with online time count, so trips added to a day without a shift don't inflate it
  const on = new Set(shiftsOn(lo, hi).map(x => x.date)), timed = inc.filter(e => on.has(e.date));
  const perH = hrs >= 0.1 ? sumOf(timed) / hrs : 0, tripsH = hrs >= 0.1 ? timed.reduce((t, e) => t + tripsOf(e), 0) / hrs : 0;
  const fares = inc.filter(isFare), n = fares.reduce((t, e) => t + tripsOf(e), 0);
  return { list, inc, exp, I, E, avg: n ? sumOf(fares) / n : 0, B: sumOf(inc.filter(e => e.bonus)), N: I - E, trips, hrs, perH, tripsH, ms, shifts: shiftsOn(lo, hi).length, brk: shiftsOn(lo, hi).flatMap(breaksOf), days };
}
// ---------- productivity: how much of the online time was spent on trips ----------
// When each trip ran: fares logged with Start and End, hourly trips, and logged trips still waiting for a fare.
function tripSpans() {
  const shifts = shiftsOn('0', '9'), out = [];
  const during = (s, e) => shifts.some(x => s < (x.end || Date.now()) && e > x.start);
  S.entries.forEach(e => {
    if (!tripsOf(e)) return;
    let s = e.start && e.mins ? happenedAt(e) : e.trip?.s, end = e.start && e.mins ? s + e.mins * 60000 : e.trip?.e;
    if (!s || !end) return;
    // an hourly trip after midnight, typed in later: its date is the shift's day, but it ran the next morning
    if (e.start && !during(s, end) && during(s + 864e5, end + 864e5)) { s += 864e5; end += 864e5; }
    out.push({ s, e: end, entry: e });
  });
  S.trips.forEach(t => out.push({ s: t.s, e: t.e || Date.now(), open: !!t.e })); // open: finished, no fare picked it yet
  return out.sort((a, b) => a.s - b.s);
}
// Two trips at once share their minutes, so overlapping times are merged and never counted twice.
const mergeSpans = a => a.reduce((out, x) => {
  const l = out[out.length - 1];
  if (l && x.s <= l.e) l.e = Math.max(l.e, x.e); else out.push({ s: x.s, e: x.e });
  return out;
}, []);
const spanMs = a => a.reduce((t, x) => t + x.e - x.s, 0);
const overlap = (a, b) => a.flatMap(x => b.map(y => ({ s: Math.max(x.s, y.s), e: Math.min(x.e, y.e) })).filter(z => z.e > z.s));
// Only days where at least half the trips have times are measured: the rest would look idle when they were not.
function productivity(lo, hi) {
  const spans = tripSpans(), days = new Map();
  const w = { on: 0, busy: 0, brk: 0, trips: 0, missing: 0, days: 0, skipped: 0, loose: [], waits: [], shifts: [], hours: [...Array(24)].map(() => ({ on: 0, busy: 0 })) };
  shiftsOn(lo, hi).forEach(x => { if (!days.has(x.date)) days.set(x.date, []); days.get(x.date).push({ s: x.start, e: x.end || Date.now(), live: !x.end, breaks: breaksOf(x), work: workSpans(x) }); });
  let fares = 0, fareMs = 0;
  const byHour = (key, a) => a.forEach(({ s, e }) => { while (s < e) { const d = new Date(s), next = Math.min(e, d.setMinutes(60, 0, 0)); w.hours[new Date(s).getHours()][key] += next - s; s = next; } });
  for (const [date, shifts] of days) {
    const inShift = shifts.map(x => spans.filter(t => t.s < x.e && t.e > x.s).map(t => ({ ...t, s: Math.max(t.s, x.s), e: Math.min(t.e, x.e) })));
    const timed = new Set(inShift.flat().map(t => t.entry?.id || t)), open = new Set(inShift.flat().filter(t => t.open).map(t => t.s)).size;
    // fares that no trip time was found for. why: 'offline' (it has times, but outside the online time), 'link' (a logged trip
    // of this shift still has no fare, so it is probably this one and its minutes are already counted) or 'none'
    const loose = inRange(date, date).filter(e => tripsOf(e) && !timed.has(e.id)).sort((a, b) => a.ts - b.ts).map(e => ({ e, why: spans.some(t => t.entry === e) ? 'offline' : 'none' }));
    const noTime = loose.filter(x => x.why === 'none');
    if (open) noTime.forEach(x => x.why = 'link');
    const missing = Math.max(0, noTime.reduce((t, x) => t + tripsOf(x.e), 0) - open);
    if (!timed.size || missing > timed.size) { w.skipped++; if (lo === hi) { w.missing += missing; w.trips += timed.size; w.loose.push(...loose); } continue; }
    w.loose.push(...loose);
    w.days++; w.trips += timed.size; w.missing += missing;
    const paid = new Map();
    shifts.forEach((x, i) => {
      const trips = mergeSpans(inShift[i]), busy = overlap(trips, x.work), withFare = inShift[i].filter(t => t.entry);
      w.on += spanMs(x.work); w.brk += spanMs(x.breaks); w.busy += spanMs(busy); w.shifts.push({ ...x, busy });
      fareMs += spanMs(overlap(mergeSpans(withFare), x.work)); withFare.forEach(t => paid.set(t.entry.id, t.entry.amount));
      if (!missing) for (let j = 1; j < trips.length; j++) { // a break in between was not waiting
        const s = trips[j - 1].e, e = trips[j].s, ms = spanMs(overlap([{ s, e }], x.work)); if (ms > 0) w.waits.push({ s, ms });
      }
      byHour('on', x.work); byHour('busy', busy);
    });
    paid.forEach(v => fares += v);
  }
  w.pct = pct(w.busy, w.on);
  w.ok = w.days > 0 && w.on >= 6 * 60000;
  w.avgWait = w.waits.length ? w.waits.reduce((t, x) => t + x.ms, 0) / w.waits.length : 0;
  w.longest = w.waits.reduce((a, x) => !a || x.ms > a.ms ? x : a, null);
  w.perTripHour = fareMs >= 6 * 60000 ? fares / (fareMs / 3600000) : 0;
  return w;
}
const hourName = h => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
const hourSpan = h => `${hourName(h)} – ${hourName((h + 1) % 24)}`;
const hourPct = x => x.on >= 30 * 60000 ? pct(x.busy, x.on) : null; // too little time online says nothing about an hour
// The driver's hours in the order they are driven, so a night shift reads left to right across midnight.
function drivenHours(w) {
  let start = 0, best = -1;
  for (let h = 0; h < 24; h++) { let n = 0; while (n < 24 && !w.hours[(h + n) % 24].on) n++; if (n > best) { best = n; start = (h + n) % 24; } }
  return [...Array(24 - best)].map((_, i) => (start + i) % 24);
}
function hourRank(w) {
  const a = w.hours.map((x, h) => [h, hourPct(x)]).filter(x => x[1] !== null).sort((x, y) => y[1] - x[1]);
  return a.length >= 3 && a[0][1] > a[a.length - 1][1] ? { best: a[0], quiet: a[a.length - 1] } : null;
}
// One day: each shift as a strip, trips filled in.
const shiftStrips = w => w.shifts.map(x => { const at = t => ((t - x.s) / (x.e - x.s) * 100).toFixed(2);
  return `<div class="strip" role="img" aria-label="${x.busy.map(b => `Trip ${hm(b.s)} to ${hm(b.e)}`).join(', ') || 'No trips'}${x.breaks.map(b => `, break ${hm(b.s)} to ${hm(b.e)}`).join('')}">${x.breaks.map(b => `<i class="brk" style="left:${at(b.s)}%;width:${(at(b.e) - at(b.s)).toFixed(2)}%"></i>`).join('')}${x.busy.map(b => `<i style="left:${at(b.s)}%;width:${(at(b.e) - at(b.s)).toFixed(2)}%"></i>`).join('')}</div>
    <div class="sparkX"><span>${hm(x.s)}</span><span>${x.live ? 'now' : hm(x.e)}</span></div>`; }).join('');
// Several days: how busy each hour of the day was. tap: columns open a bubble (dashboard only).
function hourCols(w, tap) {
  const hs = drivenHours(w), step = hs.length > 8 ? 3 : hs.length > 4 ? 2 : 1;
  return `<div class="hourCols">${hs.map((h, i) => { const p = hourPct(w.hours[h]);
    return `<span class="hc${p === null ? ' none' : ''}" ${tap ? `data-tip="prodHour" data-arg="${h}" role="button" tabindex="0" ` : ''}aria-label="${hourSpan(h)}: ${p === null ? 'too little time online' : p + '%'}"><span class="hcB"><i style="height:${p || 0}%"></i></span><small>${i % step ? '' : hourName(h)}</small></span>`; }).join('')}</div>`;
}
// The fares behind the note, each opening its own form, where a logged trip can be picked for it.
const looseWhy = { none: 'No Start and End time', link: 'Pick its logged trip', offline: 'Driven while offline' };
function prodNote(w) {
  const n = why => w.loose.filter(x => x.why === why).length, off = n('offline'), link = n('link'), many = (k, one, more) => `${k} ${k === 1 ? one : more}`;
  const text = [w.missing ? `${many(w.missing, 'trip has', 'trips have')} no Start and End time, so the real figure is higher.` : '',
    link ? `${many(link, 'fare is', 'fares are')} not matched to a logged trip yet.` : '',
    off ? `${many(off, 'trip', 'trips')} driven while offline left out.` : ''].filter(Boolean).join(' ');
  return !w.loose.length ? '' : `<details class="loose"><summary>${text} <u>Show</u></summary>${w.loose.map(({ e, why }) =>
    `<button type="button" data-fix="${esc(e.id)}"><span><b>${esc(appName(e.app))} · ${esc(tripText(e, 'No route'))}</b><small>${nice(parse(e.date))}${tm(e) ? `, ${e.trip || e.start ? '' : 'saved '}${tm(e)}` : ''} · ${looseWhy[why]}</small></span><b>${fmt(e.amount)}</b></button>`).join('')}</details>`;
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-fix]'); if (!b) return;
  closePop(); closeReport(); openEdit(b.dataset.fix);
});
const prodRows = w => kv('On trips', dur(w.busy)) + kv('Without a passenger', dur(w.on - w.busy))
  + (w.waits.length ? kv('Average wait', dur(w.avgWait)) + kv('Longest wait', `${dur(w.longest.ms)} <em>${w.days > 1 ? nice(new Date(w.longest.s)) + ', ' : ''}${hm(w.longest.s)}</em>`) : '')
  + (w.perTripHour ? kv('Fares per trip hour', fmt(w.perTripHour)) : '');
const prodSec = (w, chart) => w.ok ? sec('Productivity', kv('Online time on trips', w.pct + '%') + chart(w) + prodRows(w) + prodNote(w)) : '';
function drawProductivity(lo, hi) {
  const w = productivity(lo, hi), canTime = !!window.FareFlowAndroid?.tripTab || w.trips > 0;
  $('#prodSect').hidden = !w.ok && !(canTime && w.skipped);
  if ($('#prodSect').hidden) return;
  if (!w.ok) {
    $('#prodCard').innerHTML = `<p class="prodHint">${period === 'day' && w.trips ? `Only ${w.trips} of ${w.trips + w.missing} trips have a Start and End time, too few to measure this shift.` : `No trips with a Start and End time ${period === 'day' ? 'on this shift' : 'in this period'} yet.`} Tap Start and End on every trip to see how much of your online time earns money.</p>${prodNote(w)}`;
    return;
  }
  const note = w.skipped ? `${w.skipped} day${w.skipped === 1 ? '' : 's'} without enough trip times left out.` : '';
  $('#prodCard').innerHTML = `<div data-tip="prod" role="button" tabindex="0"><div class="prodTop"><b>${w.pct}%</b><span>of your online time was on trips</span></div>
      ${period === 'day' ? shiftStrips(w) : `<div class="strip" role="img" aria-label="${w.pct}% on trips"><i style="left:0;width:${w.pct}%"></i></div>`}
      <div class="prodKey"><span><i></i>On trips <b>${dur(w.busy)}</b></span><span><i class="w"></i>No passenger <b>${dur(w.on - w.busy)}</b></span>${w.brk ? `<span><i class="brk"></i>Break <b>${dur(w.brk)}</b></span>` : ''}</div></div>`
    + (period === 'day' ? '' : `<h3 class="prodH">Busy by hour of the day</h3>${hourCols(w, true)}`)
    + prodNote(w) + (note ? `<p class="prodHint">${note}</p>` : '');
}
function periodStats() {
  const r = range(), pr = prevRange(r);
  return { cur: stats(iso(r[0]), iso(r[1])), prev: stats(iso(pr[0]), iso(pr[1])),
    prevL: { day: 'the day before', week: 'last week', month: 'last month' }[period] };
}
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const kv = (k, v, cls = '') => `<div class="kv"><span>${k}</span><b class="${cls}">${v}</b></div>`;
function cmp(a, b, prevL, unit = '') {
  if (!b && !a) return '';
  if (!b) return `<p class="pFoot">Nothing to compare with ${prevL}.</p>`;
  const d = a - b, p = Math.round(d / Math.abs(b) * 100);
  if (Math.abs(d) < 0.005) return `<p class="pFoot">Same as ${prevL}.</p>`;
  return `<p class="pFoot"><b class="${d > 0 ? 'pos' : 'neg'}">${d > 0 ? '▲' : '▼'} ${unit}${fmt(Math.abs(d))}</b> (${d > 0 ? '+' : ''}${p}%) vs ${prevL}</p>`;
}
const head = (t, v) => `<div class="pHead"><b>${t}</b>${v ? `<span>${v}</span>` : ''}</div>`;
function sumBy(list, key) { const m = {}; list.forEach(e => { const k = e[key] || ''; m[k] = m[k] || { v: 0, n: 0 }; m[k].v += e.amount; m[k].n += e.type === 'income' ? tripsOf(e) : 1; }); return Object.entries(m).sort((a, b) => b[1].v - a[1].v); }
function busiestHour(inc) {
  const at = inc.map(happenedAt).filter(Boolean); if (at.length < 3) return null;
  const h = {}; at.forEach(t => { const x = new Date(t).getHours(); h[x] = (h[x] || 0) + 1; });
  const top = Object.entries(h).sort((a, b) => b[1] - a[1])[0]; if (!top) return null;
  const f = x => { const d = new Date(); d.setHours(x, 0, 0, 0); return d.toLocaleTimeString([], { hour: 'numeric' }); };
  return `${f(+top[0])}–${f((+top[0] + 1) % 24)}`;
}
const TIPS = {
  net() {
    const { cur: c, prev: p, prevL } = periodStats();
    return head('Net profit', 'MVR ' + fmt(c.N)) + kv('Income', '+' + fmt(c.I), 'pos') + kv('Expenses', '−' + fmt(c.E), 'neg')
      + (period !== 'day' && c.days ? kv('Per driving day', fmt(c.N / c.days)) : '') + cmp(c.N, p.N, prevL);
  },
  inc() {
    const { cur: c, prev: p, prevL } = periodStats();
    const apps = sumBy(c.inc, 'app').slice(0, 3).map(([id, x]) => kv(esc(appName(id)), `${fmt(x.v)} <em>${pct(x.v, c.I)}%</em>`)).join('');
    return head('Income', 'MVR ' + fmt(c.I)) + (apps || kv('No fares yet', '')) + (c.B ? kv('Bonuses', '+' + fmt(c.B), 'pos') : '') + (period !== 'day' && c.days ? kv('Per driving day', fmt(c.I / c.days)) : '') + cmp(c.I, p.I, prevL);
  },
  exp() {
    const { cur: c, prev: p, prevL } = periodStats();
    const cats = sumBy(c.exp, 'cat').slice(0, 3).map(([id, x]) => kv(esc(catName(id)), `${fmt(x.v)} <em>${pct(x.v, c.E)}%</em>`)).join('');
    return head('Expenses', 'MVR ' + fmt(c.E)) + (cats || kv('No expenses', '')) + (c.I ? kv('Share of income', pct(c.E, c.I) + '%') : '') + cmp(c.E, p.E, prevL);
  },
  trips() {
    const { cur: c, prev: p, prevL } = periodStats(), bh = busiestHour(c.inc);
    return head('Trips', c.trips) + kv('Avg fare', c.avg ? fmt(c.avg) : '–') + (c.hrs >= 0.1 ? kv('Trips per hour', c.tripsH.toFixed(1)) : '')
      + (bh ? kv('Busiest hour', bh) : '') + (p.trips || c.trips ? `<p class="pFoot">${c.trips - p.trips === 0 ? 'Same as' : `<b class="${c.trips > p.trips ? 'pos' : 'neg'}">${c.trips > p.trips ? '▲' : '▼'} ${Math.abs(c.trips - p.trips)}</b> vs`} ${prevL} (${p.trips})</p>` : '');
  },
  avg() {
    const { cur: c, prev: p, prevL } = periodStats(), f = c.inc.filter(isFare).map(e => e.amount / tripsOf(e));
    return head('Avg per trip', c.avg ? 'MVR ' + fmt(c.avg) : '–') + (f.length ? kv('Highest fare', fmt(Math.max(...f)), 'pos') + kv('Lowest fare', fmt(Math.min(...f))) : kv('No fares yet', ''))
      + (c.avg && p.avg ? cmp(c.avg, p.avg, prevL) : '');
  },
  margin() {
    const { cur: c, prev: p, prevL } = periodStats(), m = pct(c.N, c.I), pm = pct(p.N, p.I);
    return head('Profit margin', c.I ? m + '%' : '–') + (c.I ? `<p class="pTxt">You keep <b>MVR ${fmt(c.N / c.I * 100)}</b> of every MVR 100 you earn.</p>` : '<p class="pTxt">No income yet in this period.</p>')
      + (c.I && p.I ? `<p class="pFoot"><b class="${m >= pm ? 'pos' : 'neg'}">${m >= pm ? '▲' : '▼'} ${Math.abs(m - pm)} pts</b> vs ${prevL} (${pm}%)</p>` : '');
  },
  bonus() {
    const { cur: c, prev: p, prevL } = periodStats(), b = c.inc.filter(e => e.bonus);
    const from = sumBy(b, 'app').map(([id, x]) => kv(esc(appName(id)), fmt(x.v))).join('');
    return head('Total bonus', 'MVR ' + fmt(c.B)) + (b.length ? from + kv('Bonuses', b.length) + (b.length > 1 ? kv('Biggest', fmt(Math.max(...b.map(e => e.amount)))) : '') + kv('Share of income', pct(c.B, c.I) + '%') : kv('No bonuses yet', ''))
      + cmp(c.B, p.B, prevL);
  },
  hourly() {
    const { cur: c, prev: p, prevL } = periodStats(), h = hourlyStats(c.inc);
    return head('Hourly trips', 'MVR ' + fmt(h.I)) + kv('Trips', h.n) + kv('Time driven', dur(h.mins * 60000)) + (h.mins ? kv('Fare per hour', fmt(h.perHour)) : '')
      + (h.B ? kv('Bonuses', '+' + fmt(h.B), 'pos') : '') + cmp(h.I, hourlyStats(p.inc).I, prevL);
  },
  preorder() {
    const { cur: c, prev: p, prevL } = periodStats(), o = preStats(c.inc);
    const apps = sumBy(c.inc.filter(e => e.preorder), 'app').slice(0, 3).map(([id, x]) => kv(esc(appName(id)), `${fmt(x.v)} <em>${x.n}×</em>`)).join('');
    return head('Pre-order trips', 'MVR ' + fmt(o.I)) + kv('Trips', o.n) + (o.n ? kv('Avg fare', fmt(o.avg)) : '') + apps
      + (o.B ? kv('Bonuses', '+' + fmt(o.B), 'pos') : '') + cmp(o.I, preStats(p.inc).I, prevL);
  },
  routes() {
    const { cur: c } = periodStats();
    const rs = sumBy(onRoutes(c.inc), 'route').sort((x, y) => y[1].n - x[1].n || y[1].v - x[1].v).slice(0, 4).map(([id, x]) => kv(esc(routeName(id) || 'No route'), `${x.n}× <em>avg ${fmt(x.v / x.n)}</em>`)).join('');
    return head('Top routes', c.trips + ' trips') + (rs || kv('No trips yet', '')) + (c.B ? kv('Bonuses', fmt(c.B)) : '');
  },
  hours() {
    const { cur: c, prev: p, prevL } = periodStats();
    return head('Time online', dur(c.ms)) + kv('Income per hour', c.hrs >= 0.1 ? fmt(c.perH) : '–', 'pos') + kv('Trips per hour', c.hrs >= 0.1 ? c.tripsH.toFixed(1) : '–')
      + kv('Shifts', c.shifts) + (c.brk.length ? kv('Breaks', `${dur(spanMs(c.brk))} <em>${c.brk.length}×</em>`) : '') + (c.hrs >= 0.1 && p.hrs >= 0.1 ? cmp(c.perH, p.perH, prevL) : '');
  },
  prod() {
    const r = range(), pr = prevRange(r), w = productivity(iso(r[0]), iso(r[1])), p = productivity(iso(pr[0]), iso(pr[1]));
    const { cur: c, prevL } = periodStats(), rank = period === 'day' ? null : hourRank(w), d = w.pct - p.pct;
    return head('Productivity', w.pct + '%') + prodRows(w) + (w.perTripHour && c.hrs >= 0.1 ? kv('Income per online hour', fmt(c.perH)) : '')
      + (rank ? kv('Busiest hour', `${hourSpan(rank.best[0])} <em>${rank.best[1]}%</em>`) + kv('Quietest hour', `${hourSpan(rank.quiet[0])} <em>${rank.quiet[1]}%</em>`) : '')
      + '<p class="pTxt">Time without a passenger includes pickups. Breaks you start in the app are left out.</p>'
      + (p.ok ? `<p class="pFoot">${d ? `<b class="${d > 0 ? 'pos' : 'neg'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)} pts</b> vs` : 'Same as'} ${prevL} (${p.pct}%)</p>` : '');
  },
  prodHour(h) {
    const r = range(), x = productivity(iso(r[0]), iso(r[1])).hours[h], p = hourPct(x);
    return head(hourSpan(+h), p === null ? '–' : p + '%') + kv('Online', dur(x.on)) + kv('On trips', dur(x.busy)) + (p === null ? '<p class="pTxt">Too little time online at this hour to tell.</p>' : '');
  },
  best() {
    const r = range();
    if (period === 'day') {
      const days = [...Array(7)].map((_, i) => iso(addDays(r[0], -i))), nets = days.map(k => netOf(inRange(k, k))), driven = nets.filter((_, i) => inRange(days[i], days[i]).length).length;
      const bi = nets.indexOf(Math.max(...nets));
      return head('Last 7 days', 'MVR ' + fmt(nets.reduce((a, b) => a + b, 0))) + kv('Days driven', driven) + (driven ? kv('Avg per driving day', fmt(nets.reduce((a, b) => a + b, 0) / driven)) + kv('Best day', `${nice(parse(days[bi]))} <em>${fmt(nets[bi])}</em>`) : '');
    }
    const { cur: c } = periodStats(), dn = {};
    c.list.forEach(e => dn[e.date] = (dn[e.date] || 0) + (e.type === 'income' ? e.amount : -e.amount));
    const top = Object.entries(dn).sort((a, b) => b[1] - a[1]);
    return head('Best days', '') + (top.slice(0, 3).map(([k, v]) => kv(nice(parse(k)), fmt(v))).join('') || kv('No days yet', '')) + (c.days ? kv('Days driven', c.days) : '');
  },
  app(id) {
    const { cur: c, prev: p, prevL } = periodStats();
    const a = c.inc.filter(e => e.app === id), pa = p.inc.filter(e => e.app === id), I = sumOf(a), n = a.reduce((t, e) => t + tripsOf(e), 0);
    const tr = sumBy(a, 'route').sort((x, y) => y[1].n - x[1].n)[0]; // most trips
    return head(esc(appName(id)), 'MVR ' + fmt(I)) + kv('Trips', `${n} <em>${pct(n, c.trips)}% of all</em>`)
      + kv('Avg fare', n ? `${fmt(I / n)} <em>${c.avg ? (I / n >= c.avg ? 'above' : 'below') + ' your avg' : ''}</em>` : '–')
      + (tr && n ? kv('Top route', esc(routeName(tr[0]) || 'No route')) : '') + cmp(I, sumOf(pa), prevL);
  },
  route(id) {
    const { cur: c, prev: p, prevL } = periodStats();
    const a = onRoutes(c.inc).filter(e => (e.route || '') === id), I = sumOf(a), n = a.reduce((t, e) => t + tripsOf(e), 0);
    const ap = sumBy(a, 'app')[0], pn = onRoutes(p.inc).filter(e => (e.route || '') === id).reduce((t, e) => t + tripsOf(e), 0);
    return head(esc(routeName(id) || 'No route chosen'), n + ' trip' + (n === 1 ? '' : 's')) + kv('Income', fmt(I)) + kv('Avg fare', n ? fmt(I / n) : '–')
      + kv('Share of trips', pct(n, c.trips) + '%') + (ap ? kv('Mostly on', esc(appName(ap[0]))) : '')
      + (n || pn ? `<p class="pFoot">${pn} trip${pn === 1 ? '' : 's'} ${prevL}</p>` : '');
  },
  cat(id) {
    const { cur: c, prev: p, prevL } = periodStats();
    const a = c.exp.filter(e => e.cat === id), v = sumOf(a);
    return head(esc(catName(id)), 'MVR ' + fmt(v)) + kv('Times', a.length) + kv('Avg each', a.length ? fmt(v / a.length) : '–')
      + kv('Share of expenses', pct(v, c.E) + '%') + cmp(v, sumOf(p.exp.filter(e => e.cat === id)), prevL);
  },
};
// ---------- calendar: day bubble, full day report, full month report ----------
const MONTHS_L = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const sign = n => (n < 0 ? '−' : '') + fmt(Math.abs(n));
const up = (a, b) => { if (!b && !a) return '<span class="muted">–</span>'; if (!b) return '<span class="muted">new</span>'; const d = a - b; return `<span class="${d >= 0 ? 'pos' : 'neg'}">${d >= 0 ? '▲' : '▼'} ${fmt(Math.abs(d))}</span>`; };
const hbars = (rows, total, color) => rows.length ? rows.map(([label, v, note]) => `<div class="hb"><div class="hbT"><span>${label}</span><b>${fmt(v)}</b></div>
  <div class="hbB"><i style="width:${total ? Math.max(v / total * 100, 2).toFixed(1) : 0}%;${color ? 'background:' + color(label) : ''}"></i></div>${note ? `<small>${note}</small>` : ''}</div>`).join('') : '<div class="emptyMini">Nothing here yet.</div>';
const hourlySec = inc => { const h = hourlyStats(inc); return h.I ? sec('Hourly trips', kv('Earned', fmt(h.I), 'pos') + kv('Trips', h.n) + (h.mins ? kv('Time driven', dur(h.mins * 60000)) + kv('Fare per hour', fmt(h.perHour)) : '') + (h.B ? kv('Bonuses included', fmt(h.B)) : '')) : ''; };
const preSec = inc => { const o = preStats(inc); return o.I ? sec('Pre-order trips', kv('Earned', fmt(o.I), 'pos') + kv('Trips', o.n) + (o.n ? kv('Avg fare', fmt(o.avg)) : '') + (o.B ? kv('Bonuses included', fmt(o.B)) : '')) : ''; };
const sec = (title, body) => `<section class="rSec"><h3>${title}</h3>${body}</section>`;
const tm = e => { const t = happenedAt(e); return t ? hm(t) : ''; };
function dayFacts(k) {
  const s = stats(k, k), sh = shiftsOn(k, k);
  const times = s.inc.map(happenedAt).filter(Boolean).sort((a, b) => a - b);
  return { ...s, sh, first: times[0], last: times[times.length - 1] };
}
function calDayBubble(btn) {
  const k = btn.dataset.day, f = dayFacts(k), d = parse(k);
  const body = f.list.length || f.sh.length
    ? kv('Income', '+' + fmt(f.I), 'pos') + kv('Expenses', '−' + fmt(f.E), 'neg') + kv('Trips', `${f.trips}${f.avg ? ` <em>avg ${fmt(f.avg)}</em>` : ''}`)
      + (f.hrs >= 0.1 ? kv('Online', `${dur(f.ms)} <em>${fmt(f.perH)}/h</em>`) : '')
    : '<p class="pTxt">Nothing logged on this day.</p>';
  openPop(btn, head(nice(d), (f.list.length ? 'Net ' + sign(f.N) : '')) + body
    + `<div class="pBtns">${f.list.length || f.sh.length ? '<button type="button" class="pLink" id="popMore">See more</button>' : ''}<button type="button" class="pLink" id="popAdd">${f.list.length ? 'Open day' : 'Log for this day'}</button></div>`);
  $('#popMore') && ($('#popMore').onclick = () => { closePop(); dayReport(k); });
  $('#popAdd').onclick = () => {
    closePop();
    if (f.list.length) { period = 'day'; anchor = d; $$('#periodSeg button').forEach(x => x.classList.toggle('on', x.dataset.p === 'day')); show('home'); }
    else { resetForm(); $('#date').value = k; show('add'); }
  };
}
function openReport(sub, title, html) {
  $('#rSub').textContent = sub; $('#rTitle').textContent = title; $('#rContent').innerHTML = html;
  $('#report').hidden = false; $('#rContent').scrollTop = 0;
}
const closeReport = () => { $('#report').hidden = true; };
$('#rClose').onclick = closeReport; $('#report .bg').onclick = closeReport;
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeReport(); closePop(); } });

function dayReport(k) {
  const f = dayFacts(k), d = parse(k), prevK = iso(addDays(d, -1)), p = stats(prevK, prevK);
  // your usual driving day: the 30 days before, counting only days with fares
  const back = [...Array(30)].map((_, i) => iso(addDays(d, -i - 1))).map(x => stats(x, x)).filter(x => x.I > 0);
  const avgN = back.length ? back.reduce((t, x) => t + x.N, 0) / back.length : 0;
  const sameWd = back.filter(x => parse(x.list[0].date).getDay() === d.getDay());
  const wdN = sameWd.length ? sameWd.reduce((t, x) => t + x.N, 0) / sameWd.length : 0;
  const goal = +(S.goals?.day) || 0;
  const apps = sumBy(notHourly(f.inc), 'app').map(([id, x]) => [esc(appName(id)), x.v, `${x.n} trip${x.n === 1 ? '' : 's'} · avg ${fmt(x.v / x.n)}`]);
  const routes = sumBy(onRoutes(f.inc), 'route').sort((a, b) => b[1].n - a[1].n).map(([id, x]) => [esc(routeName(id) || 'No route'), x.v, `${x.n}× · avg ${fmt(x.v / x.n)}`]);
  if (f.B) routes.push(['Bonuses', f.B, bonusCount(f.inc.filter(e => e.bonus).length)]);
  const fares = [...f.inc].sort((a, b) => (happenedAt(a) || Infinity) - (happenedAt(b) || Infinity) || a.ts - b.ts).map(e => `<div class="tl"><span class="t">${tm(e) || '–'}</span><span class="m"><b>${esc(appName(e.app))}</b><small>${esc(tripText(e, 'No route'))}</small></span><b class="pos">+${fmt(e.amount)}</b></div>`).join('');
  const costs = f.exp.map(e => `<div class="tl"><span class="t">${tm(e) || '–'}</span><span class="m"><b>${esc(catName(e.cat))}</b>${e.note ? `<small>${esc(e.note)}</small>` : ''}</span><b class="neg">−${fmt(e.amount)}</b></div>`).join('');
  const html = `<div class="rHero"><small>Net profit</small><b>MVR ${sign(f.N)}</b>
      <div class="row3"><div><small>Income</small><span>${fmt(f.I)}</span></div><div><small>Expenses</small><span>${fmt(f.E)}</span></div><div><small>Trips</small><span>${f.trips}</span></div></div></div>`
    + sec('How it compares',
      kv('Vs the day before', up(f.N, p.N)) + kv('Vs your average day', back.length ? `${up(f.N, avgN)} <em>avg ${fmt(avgN)}</em>` : '–')
      + (sameWd.length ? kv(`Vs your usual ${DAYS[d.getDay()]}`, `${up(f.N, wdN)} <em>avg ${fmt(wdN)}</em>`) : '')
      + (goal ? kv('Daily goal', `${pct(f.I, goal)}% <em>of ${fmt(goal)}</em>`, f.I >= goal ? 'pos' : '') : ''))
    + sec('Time on the road',
      (f.sh.length ? f.sh.map(x => kv('Shift', `${hm(x.start)} → ${x.end ? hm(x.end) : 'now'}`) + breaksOf(x).map(b => kv('Break', `${hm(b.s)} → ${b.e < (x.end || Date.now()) || x.end ? hm(b.e) : 'now'} <em>${dur(b.e - b.s)}</em>`)).join('')).join('') : '')
      + kv('Online', f.hrs >= 0.1 ? dur(f.ms) : '–') + kv('Income per hour', f.hrs >= 0.1 ? fmt(f.perH) : '–') + kv('Trips per hour', f.hrs >= 0.1 ? f.tripsH.toFixed(1) : '–')
      + (f.first ? kv('First and last fare', `${hm(f.first)} – ${hm(f.last)}`) : ''))
    + prodSec(productivity(k, k), shiftStrips)
    + sec('Ride apps', hbars(apps, f.I, l => appById(S.apps.concat(RIDE_APPS).find(a => esc(a.name) === l)?.id)?.color || 'var(--brand)'))
    + hourlySec(f.inc) + preSec(f.inc)
    + sec('Routes', hbars(routes, Math.max(...routes.map(r => r[1]), 0)))
    + sec(`Fares (${f.inc.length})`, fares || '<div class="emptyMini">No fares.</div>')
    + (f.exp.length ? sec(`Expenses (${f.exp.length})`, costs) : '')
    + `<button type="button" class="ghost" id="rOpenDay">Open this day on the dashboard</button>`;
  openReport('Day report', nice(d), html);
  $('#rOpenDay').onclick = () => { closeReport(); period = 'day'; anchor = d; $$('#periodSeg button').forEach(x => x.classList.toggle('on', x.dataset.p === 'day')); show('home'); };
}

function monthReport() {
  const y = calMonth.getFullYear(), m = calMonth.getMonth(), lo = iso(new Date(y, m, 1)), hi = iso(new Date(y, m + 1, 0));
  const plo = iso(new Date(y, m - 1, 1)), phi = iso(new Date(y, m, 0));
  const c = stats(lo, hi), p = stats(plo, phi), goal = +(S.goals?.month) || 0;
  const t = today(), daysSoFar = hi < t ? new Date(y, m + 1, 0).getDate() : lo > t ? 0 : parse(t).getDate();
  const per = {}; c.list.forEach(e => { const d = per[e.date] = per[e.date] || { I: 0, E: 0 }; e.type === 'income' ? d.I += e.amount : d.E += e.amount; });
  const dn = Object.entries(per).map(([k, v]) => [k, v.I - v.E, v.I]).filter(x => x[2] > 0).sort((a, b) => b[1] - a[1]);
  const wd = [0, 1, 2, 3, 4, 5, 6].map(i => (i + S.weekStart) % 7).map(w => { const ds = dn.filter(x => parse(x[0]).getDay() === w); return [DAYS[w], ds.length ? ds.reduce((t, x) => t + x[1], 0) / ds.length : 0, ds.length ? `${ds.length} day${ds.length === 1 ? '' : 's'}` : 'not driven']; });
  const wdMax = Math.max(...wd.map(x => x[1]), 0);
  const nDays = new Date(y, m + 1, 0).getDate(), dmax = Math.max(...Object.values(per).map(v => v.I), 1);
  const spark = `<div class="spark">${[...Array(nDays)].map((_, i) => { const k = `${y}-${pad(m + 1)}-${pad(i + 1)}`, v = per[k]?.I || 0;
    return `<i class="${k === t ? 'cur' : ''}" style="height:${Math.max(v / dmax * 100, 3).toFixed(1)}%" title="${i + 1}: ${fmt(v)}"></i>`; }).join('')}</div><div class="sparkX"><span>1</span><span>${Math.ceil(nDays / 2)}</span><span>${nDays}</span></div>`;
  const apps = sumBy(notHourly(c.inc), 'app').map(([id, x]) => [esc(appName(id)), x.v, `${x.n} trips · avg ${fmt(x.v / x.n)} · ${pct(x.v, c.I)}%`]);
  const routes = sumBy(onRoutes(c.inc), 'route').sort((a, b) => b[1].n - a[1].n).slice(0, 6).map(([id, x]) => [esc(routeName(id) || 'No route'), x.v, `${x.n}× · avg ${fmt(x.v / x.n)}`]);
  if (c.B) routes.push(['Bonuses', c.B, bonusCount(c.inc.filter(e => e.bonus).length)]);
  const cats = sumBy(c.exp, 'cat').map(([id, x]) => [esc(catName(id)), x.v, `${x.n}× · ${pct(x.v, c.E)}% of expenses`]);
  const fares = c.inc.filter(isFare).map(e => e.amount / tripsOf(e));
  const html = `<div class="rHero"><small>Net profit</small><b>MVR ${sign(c.N)}</b>
      <div class="row3"><div><small>Income</small><span>${fmt(c.I)}</span></div><div><small>Expenses</small><span>${fmt(c.E)}</span></div><div><small>Trips</small><span>${c.trips}</span></div></div></div>`
    + sec('Vs last month', kv('Net profit', `${up(c.N, p.N)} <em>${fmt(p.N)}</em>`) + kv('Income', `${up(c.I, p.I)} <em>${fmt(p.I)}</em>`)
      + kv('Expenses', `${c.E - p.E > 0 ? `<span class="neg">▲ ${fmt(c.E - p.E)}</span>` : c.E - p.E < 0 ? `<span class="pos">▼ ${fmt(p.E - c.E)}</span>` : '<span class="muted">–</span>'} <em>${fmt(p.E)}</em>`)
      + kv('Trips', `${c.trips - p.trips >= 0 ? '▲' : '▼'} ${Math.abs(c.trips - p.trips)} <em>${p.trips}</em>`)
      + (goal ? kv('Monthly goal', `${pct(c.I, goal)}% <em>${c.I >= goal ? 'reached' : fmt(goal - c.I) + ' to go'}</em>`, c.I >= goal ? 'pos' : '') : ''))
    + sec('Daily income', spark)
    + sec('Driving', kv('Days driven', `${dn.length} <em>of ${daysSoFar || nDays}</em>`) + kv('Avg net per driving day', dn.length ? fmt(dn.reduce((t, x) => t + x[1], 0) / dn.length) : '–')
      + kv('Avg trips per day', dn.length ? (c.trips / dn.length).toFixed(1) : '–') + kv('Profit margin', c.I ? pct(c.N, c.I) + '%' : '–')
      + kv('Time online', c.hrs >= 0.1 ? `${dur(c.ms)} <em>${c.shifts} shift${c.shifts === 1 ? '' : 's'}</em>` : '–') + (c.brk.length ? kv('Breaks', `${dur(spanMs(c.brk))} <em>${c.brk.length}×</em>`) : '') + kv('Income per hour', c.hrs >= 0.1 ? fmt(c.perH) : '–')
      + kv('Avg fare', c.avg ? fmt(c.avg) : '–') + (fares.length ? kv('Highest fare', fmt(Math.max(...fares))) : ''))
    + prodSec(productivity(lo, hi), w => hourCols(w))
    + sec('Best days', dn.slice(0, 3).map(([k, v]) => kv(nice(parse(k)), fmt(v), 'pos')).join('') || '<div class="emptyMini">No days yet.</div>')
      .replace('</section>', (dn.length > 3 ? `<div class="kvSep"></div>` + kv('Lowest day', `${nice(parse(dn[dn.length - 1][0]))} <em>${sign(dn[dn.length - 1][1])}</em>`) : '') + '</section>')
    + sec('Best weekdays <small>avg net per driving day</small>', hbars(wd.filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]), wdMax) + (wd.some(x => !x[1]) ? `<p class="pTxt">Not driven: ${wd.filter(x => !x[1]).map(x => x[0]).join(', ')}</p>` : ''))
    + sec('Ride apps', hbars(apps, c.I))
    + hourlySec(c.inc) + preSec(c.inc)
    + sec('Top routes', hbars(routes, Math.max(...routes.map(r => r[1]), 0)))
    + sec('Expenses', hbars(cats, c.E, () => 'var(--neg)'));
  openReport('Month report', `${MONTHS_L[m]} ${y}`, html);
}

$('#view-home').addEventListener('click', ev => {
  const el = ev.target.closest('[data-tip]'); if (!el) return;
  const f = TIPS[el.dataset.tip]; if (f) openPop(el, f(el.dataset.arg ?? ''));
});
$('#view-home').addEventListener('keydown', ev => {
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('[data-tip]')) { ev.preventDefault(); ev.target.click(); }
});

// ---------- list rendering ----------
function itemHtml(e) {
  const isInc = e.type === 'income';
  const title = isInc ? appName(e.app) : catName(e.cat);
  const sub = isInc ? (e.bonus ? 'Bonus' : [tripText(e, 'Trip'), e.trips > 1 ? `${e.trips} trips` : '', e.note].filter(Boolean).join(' · '))
    : (e.note || 'Expense');
  const color = isInc ? (appById(e.app)?.color || '#888') : CAT_COLOR;
  return `<button class="item" data-id="${e.id}"><span class="ic" style="background:${color}">${esc(title.charAt(0).toUpperCase())}</span>
    <span class="mid"><b>${esc(title)}</b><small>${esc(sub)}</small></span>
    <span class="amt ${isInc ? 'pos' : 'neg'}">${isInc ? '+' : '−'}${fmt(e.amount)}</span></button>`;
}
function listHtml(list, group) {
  const sorted = [...list].sort((a, b) => b.date.localeCompare(a.date) || byTime(a, b));
  if (!group) return sorted.map(itemHtml).join('');
  let out = '', cur = null;
  const dayNet = d => sorted.filter(e => e.date === d).reduce((t, e) => t + (e.type === 'income' ? e.amount : -e.amount), 0);
  for (const e of sorted) {
    if (e.date !== cur) { cur = e.date; out += `<div class="dayHead"><span>${nice(parse(cur))}</span><span>${mvr(dayNet(cur))}</span></div>`; }
    out += itemHtml(e);
  }
  return out;
}
document.addEventListener('click', ev => {
  const it = ev.target.closest('.item, .hRow'); if (it && it.dataset.id) entryBubble(it);
});

// Tapping an entry: a bubble with its details, how it compares, and Edit / Delete.
function entryBubble(el) {
  const e = S.entries.find(x => x.id === el.dataset.id); if (!e) return;
  const isInc = e.type === 'income', d = parse(e.date);
  const title = isInc ? appName(e.app) : catName(e.cat);
  const day = stats(e.date, e.date);
  const when = nice(d) + (tm(e) && !spanText(e) && !e.trip ? ` · ${tm(e)}` : '');
  let body = kv('When', when);
  if (e.ts > 1e12 && !happenedAt({ ...e, start: '' })) body += kv('Added on', nice(new Date(e.ts)));
  if (isInc && e.bonus) {
    body += kv('Type', e.preorder ? 'Pre-order bonus' : 'Bonus') + kv('Share of the day', `${pct(e.amount, day.I)}% <em>of ${fmt(day.I)}</em>`);
  } else if (isInc && isHourly(e)) {
    if (spanText(e)) body += kv('Time', spanText(e) + (overnight(e) ? ' <em>next day</em>' : ''));
    body += kv('Time taken', dur(e.mins * 60000)) + kv('Hourly rate', fmt(e.rate)) + kv('Share of the day', `${pct(e.amount, day.I)}% <em>of ${fmt(day.I)}</em>`);
  } else if (isInc) {
    if (e.preorder) body += kv('Type', 'Pre-order trip');
    if (routeName(e.route)) body += kv('Route', esc(routeName(e.route)));
    // average fare over the 30 days before this one (same route if it has one)
    const lo = iso(addDays(d, -30));
    const past = inRange(lo, e.date).filter(x => isFare(x) && x.id !== e.id);
    const same = e.route ? past.filter(x => x.route === e.route) : [];
    const ref = same.length >= 3 ? same : past, avg = ref.length ? sumOf(ref) / ref.reduce((t, x) => t + tripsOf(x), 0) : 0;
    if (avg) { const diff = e.amount / tripsOf(e) - avg;
      body += kv(same.length >= 3 ? 'Usual for this route' : 'Your usual fare', `${fmt(avg)} <em class="${diff >= 0 ? 'pos' : 'neg'}">${diff >= 0 ? '▲' : '▼'} ${fmt(Math.abs(diff))}</em>`); }
    body += kv('Share of the day', `${pct(e.amount, day.I)}% <em>of ${fmt(day.I)}</em>`);
  } else {
    const m = e.date.slice(0, 7), monthCat = S.entries.filter(x => x.type === 'expense' && x.cat === e.cat && x.date.startsWith(m));
    body += kv(`${esc(title)} this month`, `${fmt(sumOf(monthCat))} <em>${monthCat.length}×</em>`);
    if (day.I) body += kv('Of the day\'s income', `${pct(e.amount, day.I)}%`);
  }
  if (e.trip) {
    if (!spanText(e)) body += kv('Time', `${tripSpan(e.trip)} <em>${dur(e.trip.e - e.trip.s)}</em>`);
    if (e.trip.from) body += kv('From', placeLink(e.trip.from));
    if (e.trip.to) body += kv('To', placeLink(e.trip.to));
  }
  const bills = window.FFBills?.canBill(e) ? window.FFBills : null;
  if (e.bill && bills) body += kv('Bill', bills.label(e));
  if (e.note) body += `<p class="pTxt">“${esc(e.note)}”</p>`;
  openPop(el, head(esc(title), `${isInc ? "+" : "−"}${fmt(e.amount)}`).replace("<span>", `<span class="${isInc ? "pos" : "neg"}">`) + body
    + `<div class="pBtns">${bills ? '<button type="button" class="pLink" id="popBill">Bill</button>' : ''}<button type="button" class="pLink" id="popEdit">Edit</button><button type="button" class="pLink pDel" id="popDel">Delete</button></div>`);
  if (bills) $('#popBill').onclick = () => { closePop(); bills.open(e.id); };
  $('#popEdit').onclick = () => { closePop(); openEdit(e.id); };
  $('#popDel').onclick = ev => {
    const b = ev.currentTarget;
    if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Tap again to delete'; return; }
    S.entries = S.entries.filter(x => x.id !== e.id); save(); closePop(); toast('Deleted'); refresh();
  };
}

let filter = 'all';
$$('#histFilter button').forEach(b => b.onclick = () => {
  filter = b.dataset.f; histDays = 30; $$('#histFilter button').forEach(x => x.classList.toggle('on', x === b)); renderHistory();
});
let histDays = 30;
function histRow(e) {
  const isInc = e.type === 'income';
  const title = isInc ? appName(e.app) : catName(e.cat);
  const sub = isInc ? (e.bonus ? 'Bonus' : [tripText(e, 'Trip'), e.trips > 1 ? `${e.trips} trips` : ''].filter(Boolean).join(' · ')) : (e.note || 'Expense');
  const color = isInc ? (appById(e.app)?.color || '#888') : CAT_COLOR;
  return `<button class="hRow" data-id="${e.id}"><i class="dot" style="background:${color}"></i>
    <span class="mid"><b>${esc(title)}</b><small>${esc(sub)}</small></span>
    <span class="t">${tm(e)}</span><span class="amt ${isInc ? 'pos' : 'neg'}">${isInc ? '+' : '−'}${fmt(e.amount)}</span></button>`;
}
function renderHistory() {
  const list = S.entries.filter(e => filter === 'all' || e.type === filter)
    .sort((a, b) => b.date.localeCompare(a.date) || byTime(a, b));
  if (!list.length) { $('#historyList').innerHTML = '<div class="empty">No entries yet.</div>'; return; }
  const byDay = new Map();
  list.forEach(e => { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); });
  const days = [...byDay.keys()], shown = days.slice(0, histDays);
  let out = '', curM = null;
  for (const k of shown) {
    const m = k.slice(0, 7);
    if (m !== curM) {
      curM = m;
      const ms = stats(m + '-01', m + '-31');
      const val = filter === 'income' ? '+' + fmt(ms.I) : filter === 'expense' ? '−' + fmt(ms.E) : 'Net ' + sign(ms.N);
      out += `<div class="hMonth"><b>${MONTHS_L[+m.slice(5) - 1]} ${m.slice(0, 4)}</b><span>${val}</span></div>`;
    }
    const es = byDay.get(k), f = stats(k, k);
    const trips = es.filter(e => e.type === 'income').reduce((t, e) => t + tripsOf(e), 0);
    const meta = [trips ? `${trips} trip${trips > 1 ? 's' : ''}` : '', f.hrs >= 0.1 ? dur(f.ms) + ' online' : ''].filter(Boolean).join(' · ');
    const tot = filter === 'income' ? `<b class="pos">+${fmt(f.I)}</b>` : filter === 'expense' ? `<b class="neg">−${fmt(f.E)}</b>`
      : `<b class="${f.N >= 0 ? '' : 'neg'}">${sign(f.N)}</b>`;
    out += `<div class="hDay"><button class="hHead" data-day="${k}"><span><b>${nice(parse(k))}${k === today() ? ' <em>Today</em>' : ''}</b><small>${meta || '&nbsp;'}</small></span>${tot}</button>${es.map(histRow).join('')}</div>`;
  }
  if (days.length > shown.length) out += `<button class="hMore" id="histMore">Show earlier days (${days.length - shown.length})</button>`;
  $('#historyList').innerHTML = out;
  $('#histMore') && ($('#histMore').onclick = () => { histDays += 30; renderHistory(); });
  $$('#historyList .hHead').forEach(b => b.onclick = () => calDayBubble(b));
}

// ---------- calendar ----------
let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
const short = n => n >= 10000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'k' : Math.round(n).toLocaleString('en-US');
function renderCalendar() {
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  $('#calLabel').textContent = `${['January','February','March','April','May','June','July','August','September','October','November','December'][m]} ${y}`;
  $('#calHead').innerHTML = [0, 1, 2, 3, 4, 5, 6].map(i => `<div>${DAYS[(i + S.weekStart) % 7]}</div>`).join('');
  const days = new Date(y, m + 1, 0).getDate(), lead = (new Date(y, m, 1).getDay() - S.weekStart + 7) % 7;
  const prefix = `${y}-${pad(m + 1)}-`, t = today();
  const by = {};
  S.entries.forEach(e => { if (e.date.startsWith(prefix)) { const d = by[e.date] = by[e.date] || { i: 0, x: 0 }; if (e.type === 'income') d.i += e.amount; else d.x += e.amount; } });
  const shiftDays = new Set(shiftsOn(prefix + '01', prefix + '31').map(x => x.date));
  let h = '<button class="blank" tabindex="-1"></button>'.repeat(lead);
  for (let d = 1; d <= days; d++) {
    const k = prefix + pad(d), v = by[k];
    h += `<button data-day="${k}" class="${k === t ? 'today' : ''} ${v ? 'has' : ''} ${shiftDays.has(k) ? 'shift' : ''}"><span class="d">${d}</span>${v?.i ? `<small class="pos">${short(v.i)}</small>` : ''}${v?.x ? `<small class="neg">${short(v.x)}</small>` : ''}</button>`;
  }
  $('#calGrid').innerHTML = h;
  $$('#calGrid button[data-day]').forEach(b => b.onclick = () => calDayBubble(b));
  const vals = Object.values(by);
  const I = vals.reduce((a, v) => a + v.i, 0), X = vals.reduce((a, v) => a + v.x, 0);
  $('#calTotals').innerHTML = `<div class="lbl">Month net profit</div><div class="big">${mvr(I - X)}</div>
    <div class="row3"><div><div class="lbl">Income</div><div class="pos">${fmt(I)}</div></div><div><div class="lbl">Expenses</div><div class="neg">${fmt(X)}</div></div><div><div class="lbl">Days driven</div><div>${vals.filter(v => v.i).length}</div></div></div>`;
}
$('#calTotals').onclick = () => monthReport();
$('#calTotals').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); monthReport(); } };
$('#calPrev').onclick = () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderCalendar(); };
$('#calNext').onclick = () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderCalendar(); };

// ---------- form ----------
let fType = 'income', fApp = null, fCat = null, fRoute = null, fBonus = false, fKind = 'regular', fOldTime = false; // fKind: regular, hourly or preorder. fOldTime: editing an hourly trip that has no start and end
function chips(el, items, sel, onPick) {
  el.innerHTML = items.map(i => `<button type="button" data-id="${esc(i.id)}" class="${i.id === sel ? 'on' : ''}">${esc(i.name)}</button>`).join('');
  el.querySelectorAll('button').forEach(b => b.onclick = () => { onPick(b.dataset.id); el.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
}
// Trip details on the fare form, grouped by where the trip starts (same as Settings).
function drawRouteChips() {
  const el = $('#routeChips'), groups = new Map(), other = [];
  S.routes.forEach(r => { const p = splitRoute(r.name); if (p) { if (!groups.has(p[0])) groups.set(p[0], []); groups.get(p[0]).push([r, p[1]]); } else other.push([r, r.name]); });
  const btn = ([r, label]) => `<button type="button" data-id="${esc(r.id)}" class="${r.id === fRoute ? 'on' : ''} ${TERMINALS[label] ? 'term' : ''}" aria-label="${esc(r.name)}">${placeHtml(label)}</button>`;
  const row = (from, items) => `<div class="rrow"><span class="rlab">${from}</span><div class="chips">${items.map(btn).join('')}</div></div>`;
  el.innerHTML = [...groups].map(([from, items]) => row(`${placeHtml(from)} <i>↔</i>`, items)).join('') + (other.length ? row('Other', other) : '');
  el.querySelectorAll('button').forEach(b => b.onclick = () => {
    fRoute = fRoute === b.dataset.id ? null : b.dataset.id; // tap again to clear
    el.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.id === fRoute));
  });
}
// ---------- trips logged with the Start and End buttons ----------
let fTrip = null, tripsAll = false; // fTrip: the logged trip this fare belongs to
const tripSpan = t => `${hm(t.s)} – ${hm(t.e)}`;
const tripPlaces = t => t.from?.p && t.to?.p ? `${t.from.p} to ${t.to.p}` : t.from?.p ? `From ${t.from.p}` : t.to?.p ? `To ${t.to.p}` : t.from || t.to ? 'Place not recognised' : 'No location';
const placeLink = p => `<a href="https://www.google.com/maps/search/?api=1&query=${+p.lat},${+p.lng}" target="_blank" rel="noopener">${esc(p.p || 'Open map')}</a>`;
// The day a logged trip counts toward: the shift it was driven in, or its own date.
function tripDay(t) {
  const x = [...S.shifts, ...(S.online ? [S.online] : [])].reverse().find(x => t.s >= x.start - 15 * 60000 && t.s <= (x.end || Infinity));
  return x ? { date: x.date, shift: x.id } : { date: iso(new Date(t.s)) };
}
const loggedTrip = () => S.trips.find(t => t.id === fTrip);
function drawTrips() {
  const el = $('#tripPick'), edited = S.entries.find(x => x.id === $('#editId').value);
  const done = S.trips.filter(t => t.e).sort((a, b) => b.s - a.s), now = S.trips.filter(t => !t.e).sort((a, b) => a.s - b.s);
  el.hidden = fType !== 'income' || fBonus || !!edited?.trip || !(done.length || now.length);
  if (el.hidden) return;
  if (!loggedTrip()) fTrip = null;
  const shown = tripsAll ? done : done.filter((t, i) => i < 3 || t.id === fTrip);
  const day = t => { const k = iso(new Date(t.s)); return k === today() ? '' : `${nice(parse(k))}, `; };
  el.innerHTML = `<div class="tripHead">Trips without a fare</div>`
    + now.map((t, i) => `<p class="tripNow"><i></i>${now.length > 1 ? `Trip ${i + 1}` : 'On a trip'} since ${hm(t.s)}${t.from?.p ? ' from ' + esc(t.from.p) : ''}</p>`).join('')
    + shown.map(t => `<button type="button" class="tripRow ${t.id === fTrip ? 'on' : ''}" data-trip="${esc(t.id)}" aria-pressed="${t.id === fTrip}"><span><b>${esc(tripPlaces(t))}</b><small>${day(t)}${tripSpan(t)}</small></span><small>${dur(t.e - t.s)}</small></button>`).join('')
    + `<div class="tripFoot">${done.length > shown.length ? `<button type="button" class="link" id="tripsMore">Show all ${done.length}</button>` : ''}${fTrip ? '<button type="button" class="link tripDel" id="tripDel">Delete this trip</button>' : ''}</div>`;
  el.querySelectorAll('[data-trip]').forEach(b => b.onclick = () => pickTrip(b.dataset.trip === fTrip ? null : b.dataset.trip));
  if ($('#tripsMore')) $('#tripsMore').onclick = () => { tripsAll = true; drawTrips(); };
  if ($('#tripDel')) $('#tripDel').onclick = ev => {
    const b = ev.currentTarget, id = fTrip;
    if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Tap again to delete'; return; }
    S.trips = S.trips.filter(t => t.id !== id); window.FFTrips?.forget(id); fTrip = null; save(); drawForm(); toast('Trip deleted');
  };
}
// Fill the form from a logged trip. The driver can still change everything.
function pickTrip(id) {
  fTrip = id; const t = loggedTrip();
  if (t) {
    const a = t.from?.p, b = t.to?.p;
    fRoute = a && b ? S.routes.find(r => { const p = splitRoute(r.name); return p && ((p[0] === a && p[1] === b) || (p[0] === b && p[1] === a)); })?.id || null : null;
    $('#date').value = tripDay(t).date;
    $('#start').value = hhmm(t.s); $('#end').value = hhmm(t.e); fOldTime = false;
  }
  drawForm();
}
function addFromTrip(id) { closeCycle(); resetForm(); show('add'); pickTrip(id); }

function drawForm() {
  $$('#typeSeg button').forEach(b => b.classList.toggle('on', b.dataset.t === fType));
  const hourly = fType === 'income' && fKind === 'hourly';
  $('#tripSeg').hidden = fType !== 'income' || fBonus;
  $$('#tripSeg button').forEach(b => b.classList.toggle('on', b.dataset.k === fKind));
  $('#hourlyFields').hidden = !hourly || fBonus;
  $('#hourlyFare').hidden = !hourly || fBonus;
  $('#amountLbl').hidden = hourly && !fBonus;
  $('#incomeFields').hidden = fType !== 'income' || hourly;
  $('#expenseFields').hidden = fType !== 'expense';
  $('#noteWrap').hidden = fType !== 'expense';
  // a new fare can carry a bonus; when editing a bonus on its own, the route picker is not needed
  $('#bonusWrap').hidden = fType !== 'income' || !!$('#editId').value;
  $('#routeWrap').hidden = fBonus;
  $('#amountLbl').firstChild.textContent = fBonus ? 'Bonus amount (MVR)' : 'Amount (MVR)';
  chips($('#appChips'), S.apps, fApp, v => fApp = v);
  drawTrips();
  drawRouteChips();
  drawDateHint();
  drawHourlyFare();
  chips($('#catChips'), S.cats, fCat, v => fCat = v);
}
$$('#typeSeg button').forEach(b => b.onclick = () => { fType = b.dataset.t; drawForm(); });
$$('#tripSeg button').forEach(b => b.onclick = () => { fKind = b.dataset.k; drawForm(); });

// Say which day the entry will count toward whenever it is not today.
function drawDateHint() {
  const v = $('#date').value, el = $('#dateHint');
  el.hidden = !v || v === today();
  if (!el.hidden) el.textContent = `Counts toward ${nice(parse(v))}${v === S.online?.date ? ', your current shift' : ''}`;
}
$('#date').addEventListener('input', drawDateHint);

// Hourly trip: rate × time between start and end, worked out as the driver types.
function hourlyInput() {
  const num = id => Math.max(0, parseFloat($(id).value) || 0);
  const rate = Math.round(num('#rate') * 100) / 100, start = fOldTime ? '' : $('#start').value, end = fOldTime ? '' : $('#end').value;
  const mins = fOldTime ? Math.round(num('#hrs') * 60 + num('#mins')) : minsBetween(start, end);
  return { rate, mins, start, end, fare: Math.round(rate * mins / 60 * 100) / 100 };
}
function drawHourlyFare() {
  $('#clockRow').hidden = fOldTime; $('#oldTimeRow').hidden = !fOldTime;
  const h = hourlyInput(), bonus = $('#editId').value ? 0 : Math.max(0, parseFloat($('#bonus').value) || 0);
  $('#hourlyFare').innerHTML = `<div><small>${bonus ? 'Fare + bonus' : 'Fare'}</small><span>${h.rate && h.mins ? `${dur(h.mins * 60000)} × ${fmt(h.rate)}/h${bonus ? ` + ${fmt(bonus)}` : ''}` : h.mins ? dur(h.mins * 60000) + ' · enter the rate' : fOldTime ? 'Enter the rate and time' : 'Enter the start and end time'}</span>${overnight(h) ? '<small>Ends the next day</small>' : ''}</div><b>MVR ${fmt(h.fare + bonus)}</b>`;
}
['#rate', '#start', '#end', '#hrs', '#mins', '#bonus'].forEach(id => $(id).addEventListener('input', drawHourlyFare));

function resetForm() {
  $('#entryForm').reset(); $('#editId').value = '';
  $('#date').value = workDay();
  fType = 'income';
  fApp = S.entries.filter(e => e.type === 'income' && !isHourly(e)).sort((a, b) => b.ts - a.ts)[0]?.app || S.apps[0]?.id || null;
  if (!appById(fApp)) fApp = S.apps[0]?.id || null;
  fCat = S.cats[0]?.id || null; fRoute = fTrip = null; fBonus = fOldTime = tripsAll = false; fKind = 'regular';
  $('#rate').value = S.entries.filter(e => e.rate).sort((a, b) => b.ts - a.ts)[0]?.rate || ''; // same rate as last time
  $('#saveBtn').textContent = 'Save';
  $('#cancelEdit').hidden = $('#deleteBtn').hidden = true;
  drawForm();
}
function openEdit(id) {
  const e = S.entries.find(x => x.id === id); if (!e) return;
  $('#editId').value = id; fType = e.type; fTrip = null;
  $('#amount').value = e.amount; $('#date').value = e.date;
  $('#note').value = e.note || '';
  if (e.type === 'income') { fApp = e.app; fRoute = e.route || null; } else { fCat = e.cat; }
  fBonus = !!e.bonus; fKind = isHourly(e) ? 'hourly' : e.preorder ? 'preorder' : 'regular';
  if (isHourly(e)) fApp = null;
  fOldTime = isHourly(e) && !e.bonus && !e.start;
  if (e.rate) { $('#rate').value = e.rate; $('#start').value = e.start || ''; $('#end').value = e.end || ''; $('#hrs').value = Math.floor(e.mins / 60); $('#mins').value = e.mins % 60; }
  $('#saveBtn').textContent = 'Save changes';
  $('#cancelEdit').hidden = $('#deleteBtn').hidden = false;
  drawForm(); show('add');
}
$('#entryForm').onsubmit = ev => {
  ev.preventDefault();
  let amount = parseFloat($('#amount').value) || 0;
  const id0 = $('#editId').value, hourly = fType === 'income' && fKind === 'hourly', pre = fType === 'income' && fKind === 'preorder', h = hourly && !fBonus ? hourlyInput() : null;
  if (h) amount = h.fare;
  const bonus = fType === 'income' && !id0 ? Math.round((parseFloat($('#bonus').value) || 0) * 100) / 100 : 0;
  if (h && !fOldTime && !h.start !== !h.end) return toast(h.start ? 'Enter the end time' : 'Enter the start time');
  if (h && h.start && h.start === h.end) return toast('Start and end time are the same');
  if (h && h.mins && !h.rate) return toast('Enter the hourly rate');
  if (h && !h.mins && !(bonus > 0)) return toast(fOldTime ? 'Enter the time taken' : 'Enter the start and end time');
  if (!(amount > 0) && !(bonus > 0)) return toast(fType === 'income' && !id0 ? 'Enter an amount or a bonus' : 'Enter an amount');
  if (fType === 'income' && !hourly && !fApp) return toast('Pick a ride app');
  if (fType === 'expense' && !fCat) return toast('Pick an expense type');
  const id = id0;
  const prev = S.entries.find(x => x.id === id);
  // only a bonus typed in: save it as a bonus entry on its own
  const bonusOnly = !prev && !(amount > 0) && bonus > 0;
  if (bonusOnly) amount = bonus;
  const trip = fType === 'income' && !bonusOnly ? loggedTrip() : null, on = trip && tripDay(trip);
  let autoOn = false;
  if (!prev && fType === 'income' && !S.online && !on?.shift && ($('#date').value || today()) === today()) {
    // a trip that just ended was driven online too: start the shift with it
    const start = trip && Date.now() - trip.e < 30 * 60000 && iso(new Date(trip.s)) === today() ? Math.max(trip.s, S.shifts[S.shifts.length - 1]?.end || 0) : Date.now();
    S.online = { id: uid(), date: today(), start }; autoOn = true; drawShiftBtn();
  }
  const entry = {
    id: id || uid(), type: fType, amount: Math.round(amount * 100) / 100, date: $('#date').value || today(),
    app: hourly ? HOURLY.id : fType === 'income' ? fApp : (prev?.app || ''), ts: prev?.ts || Date.now(),
  };
  const sh = on?.shift && on.date === entry.date ? on.shift : prev && prev.date === entry.date ? prev.shift : (S.online && entry.date === S.online.date ? S.online.id : null);
  if (sh) entry.shift = sh;
  if (pre) entry.preorder = true;
  if (prev?.bill && fType === 'income') entry.bill = prev.bill;
  if (fType === 'income' && (bonusOnly || prev?.bonus)) { entry.bonus = true; if (prev?.start) entry.start = prev.start; }
  else if (h) { entry.rate = h.rate; entry.mins = h.mins; if (h.start) { entry.start = h.start; entry.end = h.end; } if (prev?.note) entry.note = prev.note; }
  else if (fType === 'income') {
    if (fRoute) entry.route = fRoute;
    if (prev?.trips) entry.trips = prev.trips; // keep counts from older entries
    if (prev?.note) entry.note = prev.note;
  } else { entry.cat = fCat; const n = $('#note').value.trim(); if (n) entry.note = n; }
  if (trip) {
    entry.trip = { id: trip.id, s: trip.s, e: trip.e, from: trip.from, to: trip.to };
    window.FFTrips?.learn(entry.trip, routeName(entry.route));
    S.trips = S.trips.filter(t => t !== trip);
  } else if (prev?.trip && fType === 'income') entry.trip = prev.trip;
  if (prev) Object.keys(prev).forEach(k => delete prev[k]), Object.assign(prev, entry); else S.entries.push(entry);
  // a fare with a bonus: the bonus is kept as its own entry so trips and fare averages stay true
  if (!prev && !bonusOnly && bonus > 0) S.entries.push({ id: uid(), type: 'income', bonus: true, amount: bonus, date: entry.date, app: entry.app, ts: entry.ts + 1, ...(entry.start ? { start: entry.start } : {}), ...(pre ? { preorder: true } : {}), ...(entry.shift ? { shift: entry.shift } : {}) });
  save();
  const past = entry.date === today() ? '' : ' to ' + nice(parse(entry.date));
  const got = amount + (bonusOnly ? 0 : bonus);
  toast(prev ? 'Updated' : (fType === 'income' ? `+${fmt(got)} saved${past}` + (bonus > 0 && !bonusOnly ? ` (incl. ${fmt(bonus)} bonus)` : '') + (autoOn ? ' · you are now online' : onBreak() ? ' · you are still on a break' : '') : `−${fmt(amount)} saved${past}`));
  anchor = parse(entry.date);
  resetForm(); show('home');
};
$('#cancelEdit').onclick = () => { resetForm(); show('history'); };
$('#deleteBtn').onclick = () => {
  const id = $('#editId').value;
  if (!confirm('Delete this entry?')) return;
  S.entries = S.entries.filter(e => e.id !== id); save(); toast('Deleted'); resetForm(); show('history');
};

// ---------- settings ----------
function renderSettings() {
  window.FFTrips?.card();
  const used = (field, id) => S.entries.some(e => e[field] === id);
  $('#appsEdit').innerHTML = RIDE_APPS.map(a => { const on = S.apps.some(x => x.id === a.id); return `<li><span><i class="dot" style="background:${a.color}"></i>${esc(a.name)}</span>
    <button class="switch ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(a.name)}" data-app="${a.id}"><i></i></button></li>`; }).join('');
  $('#catsEdit').innerHTML = S.cats.map(c => `<li><span>${esc(c.name)}</span><button data-cat="${c.id}">Remove</button></li>`).join('');
  $$('#appsEdit button').forEach(b => b.onclick = () => {
    const id = b.dataset.app, on = S.apps.some(x => x.id === id);
    if (on && S.apps.length <= 1) return toast('Keep at least one app on');
    const ids = new Set(S.apps.map(x => x.id)); on ? ids.delete(id) : ids.add(id);
    S.apps = RIDE_APPS.filter(r => ids.has(r.id)).map(r => ({ ...r })); save(); renderSettings();
    toast(`${appName(id)} ${on ? 'off' : 'on'}`);
  });
  $$('#catsEdit button').forEach(b => b.onclick = () => {
    if (S.cats.length <= 1) return toast('Keep at least one type');
    if (used('cat', b.dataset.cat) && !confirm('This type has entries. Remove it anyway? Old entries will show as "Other".')) return;
    S.cats = S.cats.filter(c => c.id !== b.dataset.cat); save(); renderSettings();
  });
  renderRoutes();
  $('#themePick').innerHTML = THEMES.map(t => `<button data-theme-id="${t.id}" class="${t.id === (S.theme || 'lagoon') ? 'on' : ''}"><div class="sw" style="background:linear-gradient(135deg,${t.c[0]} 0 55%,${t.c[1]} 55% 75%,${t.c[2]} 75%)"></div>${t.name}</button>`).join('');
  $$('.goals input').forEach(i => i.value = S.goals?.[i.dataset.goal] || '');
  $$('#themePick button').forEach(b => b.onclick = () => { S.theme = b.dataset.themeId; save(); applyTheme(); renderSettings(); });
  $$('#weekSeg button').forEach(b => b.classList.toggle('on', +b.dataset.w === S.weekStart));
  const sv = (k, t) => { const el = $('#sv-' + k); if (el) el.textContent = t; };
  sv('theme', (THEMES.find(t => t.id === S.theme) || THEMES[0]).name);
  const g = S.goals || {};
  sv('goals', g.day || g.week || g.month ? [g.day && `${g.day}/day`, g.week && `${g.week}/wk`, g.month && `${g.month}/mo`].filter(Boolean).join(' · ') : 'Not set');
  sv('apps', `${S.apps.length} on`);
  sv('routes', `${S.routes.length}`);
  sv('cats', `${S.cats.length}`);
  sv('week', { 0: 'Sunday', 6: 'Saturday', 1: 'Monday' }[S.weekStart] || '');
  sv('backup', S.lastBackup ? 'Saved ' + new Date(S.lastBackup).toLocaleDateString() : '');
  $('#lastBackup').textContent = S.lastBackup ? `Last backup: ${new Date(S.lastBackup).toLocaleString()}` : 'No backup saved yet.';
}
// ---------- routes: grouped by starting point, edit mode to remove, From × To picker to add ----------
const PLACES = ['Malé', 'PH 1', 'PH 2', 'T 1', 'T 2', 'T 3'];
// Airport terminals (Shahyd): T 1 International, T 2 Domestic, T 3 Seaplane. Every route works both ways.
const TERMINALS = { 'T 1': 'International', 'T 2': 'Domestic', 'T 3': 'Seaplane' };
const placeHtml = p => TERMINALS[p] ? `<span class="pl">${esc(p)}<small>${TERMINALS[p]}</small></span>` : esc(p);
const splitRoute = n => { const p = String(n).split(/\s*×\s*/); return p.length === 2 && p[0] && p[1] ? p : null; };
let routeEditing = false;
function renderRoutes() {
  const groups = new Map(), other = [];
  S.routes.forEach(r => { const p = splitRoute(r.name); if (p) { if (!groups.has(p[0])) groups.set(p[0], []); groups.get(p[0]).push([r, p[1]]); } else other.push([r, r.name]); });
  const chip = ([r, label]) => `<button type="button" class="rchip" data-route="${esc(r.id)}" ${routeEditing ? '' : 'tabindex="-1"'}>${placeHtml(label)}${routeEditing ? '<i aria-hidden="true">×</i>' : ''}</button>`;
  const block = (title, items) => `<div class="rgroup"><div class="rfrom">${title}</div><div class="rchips">${items.map(chip).join('')}</div></div>`;
  $('#routesEdit').className = routeEditing ? 'editing' : '';
  $('#routesEdit').innerHTML = [...groups].map(([from, items]) => block(`<b>${esc(from)}</b>${TERMINALS[from] ? ' (' + TERMINALS[from] + ')' : ''} ↔`, items)).join('')
    + (other.length ? block('Other', other) : '') || '<div class="emptyMini">No routes yet. Add one below.</div>';
  $('#routeEditBtn').textContent = routeEditing ? 'Done' : 'Edit';
  $('#addRouteForm').hidden = routeEditing;
  $$('#routesEdit .rchip').forEach(b => b.onclick = () => {
    if (!routeEditing) return;
    const r = S.routes.find(x => x.id === b.dataset.route);
    if (S.entries.some(e => e.route === r.id) && !confirm(`Some trips use ${r.name}. Remove it anyway? Those trips will show without a route.`)) return;
    S.routes = S.routes.filter(x => x.id !== r.id); save(); renderSettings(); toast(r.name + ' removed');
  });
  const places = [...new Set([...PLACES, ...S.routes.flatMap(r => splitRoute(r.name) || [])])];
  const opts = places.map(p => `<option value="${esc(p)}">${esc(p)}${TERMINALS[p] ? ' · ' + TERMINALS[p] : ''}</option>`).join('');
  const f = $('#routeFrom'), t = $('#routeTo'), fv = f.value, tv = t.value;
  f.innerHTML = opts; t.innerHTML = opts;
  f.value = fv || 'Malé'; t.value = tv || 'PH 1';
}
$('#routeEditBtn').onclick = () => { routeEditing = !routeEditing; renderRoutes(); };
function addRoute(n) {
  n = n.trim(); if (!n) return;
  if (S.routes.some(r => r.name.toLowerCase() === n.toLowerCase())) return toast(n + ' is already in the list');
  S.routes.push({ id: uid(), name: n }); save(); renderSettings(); toast(n + ' added');
}
$('#addRouteForm').onsubmit = ev => { ev.preventDefault(); addRoute($('#newRoute').value); $('#newRoute').value = ''; };
$('#addRouteForm .routePick button').onclick = ev => {
  ev.preventDefault();
  const a = $('#routeFrom').value, b = $('#routeTo').value;
  // Malé × PH 1 and PH 1 × Malé are the same trip
  if (a !== b && S.routes.some(r => { const p = splitRoute(r.name); return p && p[0] === b && p[1] === a; })) return toast(`${b} × ${a} is already in the list (routes go both ways)`);
  addRoute(`${a} × ${b}`);
};
$('#addCatForm').onsubmit = ev => {
  ev.preventDefault(); const n = $('#newCat').value.trim(); if (!n) return;
  S.cats.push({ id: uid(), name: n }); $('#newCat').value = ''; save(); renderSettings(); toast('Type added');
};
$$('.goals input').forEach(i => i.onchange = () => {
  S.goals = Object.assign({ day: 0, week: 0, month: 0 }, S.goals);
  S.goals[i.dataset.goal] = Math.max(0, Math.round(parseFloat(i.value) || 0)); save(); renderSettings(); toast('Goal saved');
});
$$('#weekSeg button').forEach(b => b.onclick = () => { S.weekStart = +b.dataset.w; save(); renderSettings(); });

// ---------- backup ----------
function download(name, text, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
$('#exportJson').onclick = () => {
  S.lastBackup = Date.now(); save();
  download(`fareflow-backup-${today()}.json`, JSON.stringify({ app: 'FareFlow', version: 1, ...S }, null, 1), 'application/json');
  renderSettings(); toast('Backup saved');
};
$('#exportCsv').onclick = () => {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const where = p => p ? `${p.p ? p.p + ' ' : ''}(${p.lat}, ${p.lng})` : '';
  const rows = [['Date', 'Type', 'Ride app', 'Trip details', 'Expense type', 'Amount (MVR)', 'Trips', 'Note', 'Start', 'End', 'From', 'To']];
  [...S.entries].sort((a, b) => a.date.localeCompare(b.date)).forEach(e =>
    rows.push([e.date, e.type, e.type === 'income' && !isHourly(e) ? appName(e.app) : '', isHourly(e) ? 'Hourly trip' + (e.bonus ? ' bonus' : ` (${spanText(e) ? spanText(e) + ', ' : ''}${hourlyText(e)})`) : e.preorder ? tripText(e, 'Trip') : routeName(e.route), e.type === 'expense' ? catName(e.cat) : '', e.amount.toFixed(2), tripsOf(e) || '', e.note, ...(e.trip ? [hm(e.trip.s), hm(e.trip.e), where(e.trip.from), where(e.trip.to)] : [])]));
  download(`fareflow-${today()}.csv`, rows.map(r => r.map(q).join(',')).join('\r\n'), 'text/csv');
};
$('#importFile').onchange = ev => {
  const f = ev.target.files[0]; if (!f) return;
  f.text().then(t => {
    const d = JSON.parse(t);
    if (!Array.isArray(d.entries) || !Array.isArray(d.apps) || !Array.isArray(d.cats)) throw new Error('bad');
    if (!confirm(`Restore ${d.entries.length} entries from this backup? This replaces what is on this phone now.`)) return;
    S = Object.assign(defaults(), { entries: d.entries, apps: d.apps, cats: d.cats, routes: Array.isArray(d.routes) ? d.routes : defaults().routes, theme: d.theme || S.theme, goals: d.goals || S.goals, billing: d.billing || S.billing || {}, shifts: Array.isArray(d.shifts) ? d.shifts : [], trips: Array.isArray(d.trips) ? d.trips : S.trips, spots: Array.isArray(d.spots) ? d.spots : S.spots, online: d.online || null, weekStart: d.weekStart ?? 0, lastBackup: d.lastBackup ?? null });
    normalizeApps(); save(); applyTheme(); renderSettings(); toast('Backup restored');
  }).catch(() => toast('That file is not a FareFlow backup')).finally(() => ev.target.value = '');
};

// ---------- hooks for cloud.js (accounts + sync) ----------
function refresh() {
  normalizeApps();
  drawShiftBtn();
  const v = $('.view.active')?.id.replace('view-', '');
  if (v === 'home') renderHome();
  if (v === 'history') renderHistory();
  if (v === 'calendar') renderCalendar();
  if (v === 'settings') renderSettings();
  if (v === 'add' && !$('#editId').value) drawForm();
}
window.FF = {
  get S() { return S; },
  // Replace all data (after sign-in or sign-out). Does not trigger a sync.
  setState(next) { S = Object.assign(defaults(), next); normalizeApps(); persist(); applyTheme(); resetForm(); anchor = parse(workDay()); refresh(); },
  persist, refresh, defaults, toast, esc, show, applyTheme, remindOnline, addFromTrip, tripStarted, onBreak,
  // for bills.js
  save, happenedAt, fmt, dur, iso, parse, addDays, nice, routeName, splitRoute, isHourly, openReport, closeReport, THEMES, TERMINALS,
};

// ---------- ride cycle reminder ----------
// Shown when the app opens (and when it comes back after a while) if the driver is offline.
let hiddenAt = 0;
function remindOnline() {
  if (S.online || fTrip || document.documentElement.classList.contains('gated') || !$('#remind').hidden) return;
  openCycle('offline');
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 10 * 60e3) remindOnline();
});

// ---------- start ----------
// No zooming: iOS ignores user-scalable=no, so block pinch gestures there too.
['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
drawShiftBtn();
resetForm();
anchor = parse(workDay());
show('home');
// With accounts on, cloud.js shows the reminder after sign-in and the first sync.
setTimeout(() => { if (!window.FFCloud) remindOnline(); }, 400);
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  // Check for a new version on every open, and reload once when it takes over.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
})();
