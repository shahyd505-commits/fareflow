/* FareFlow — offline ride earnings tracker. All data lives in localStorage on the device. */
(() => {
'use strict';

const KEY = 'fareflow.v1';
const COLORS = ['#1f7a4d', '#2b5fa8', '#8a4fb3', '#c07a12', '#2a8c8c', '#a83a5a'];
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
  apps: [
    { id: 'avas', name: 'Avas ride', color: COLORS[0] },
    { id: 'nala', name: 'Nala Taxi', color: COLORS[1] },
  ],
  cats: [
    { id: 'fuel', name: 'Fuel' },
    { id: 'maint', name: 'Maintenance' },
    { id: 'sub', name: 'App subscription' },
    { id: 'clean', name: 'Car cleaning' },
  ],
  routes: ROUTES.map((n, i) => ({ id: 'r' + (i + 1), name: n })),
  weekStart: 0,
  theme: 'lagoon',
  lastBackup: null,
});

let S;
try { S = Object.assign(defaults(), JSON.parse(localStorage.getItem(KEY) || '{}')); }
catch { S = defaults(); }
const save = () => localStorage.setItem(KEY, JSON.stringify(S));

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
const appById = id => S.apps.find(a => a.id === id);
const catById = id => S.cats.find(c => c.id === id);
const appName = id => appById(id)?.name || (id ? 'Removed app' : 'Shared');
const catName = id => catById(id)?.name || 'Other';
const routeName = id => S.routes.find(r => r.id === id)?.name || '';
const tripsOf = e => e.type !== 'income' ? 0 : (e.trips || 1);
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
  document.querySelector('meta[name=theme-color]').content = t.c[0];
}
applyTheme();

// ---------- navigation ----------
function show(v) {
  $$('.view').forEach(x => x.classList.toggle('active', x.id === 'view-' + v));
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  $('#topSub').textContent = { home: 'Ride earnings', add: $('#editId').value ? 'Edit entry' : 'New entry', history: 'All entries', settings: 'Settings', calendar: 'Calendar' }[v];
  if (v === 'home') renderHome();
  if (v === 'history') renderHistory();
  if (v === 'calendar') renderCalendar();
  if (v === 'settings') renderSettings();
  window.scrollTo(0, 0);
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
  if (period === 'day') return iso(s) === t ? 'Today' : iso(s) === iso(addDays(new Date(), -1)) ? 'Yesterday' : nice(s);
  if (period === 'week') return `${s.getDate()} ${MONTHS[s.getMonth()]} – ${e.getDate()} ${MONTHS[e.getMonth()]}`;
  return `${['January','February','March','April','May','June','July','August','September','October','November','December'][s.getMonth()]} ${s.getFullYear()}`;
}
$$('#periodSeg button').forEach(b => b.onclick = () => {
  period = b.dataset.p; anchor = new Date();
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
function renderHome() {
  const r = range(), lo = iso(r[0]), hi = iso(r[1]);
  $('#periodLabel').textContent = periodLabel(r);
  const list = S.entries.filter(e => e.date >= lo && e.date <= hi);
  const inc = list.filter(e => e.type === 'income'), exp = list.filter(e => e.type === 'expense');
  const sum = a => a.reduce((t, e) => t + e.amount, 0);
  const I = sum(inc), E = sum(exp);
  $('#netTotal').textContent = mvr(I - E);
  $('#incTotal').textContent = fmt(I);
  $('#expTotal').textContent = fmt(E);
  $('#tripTotal').textContent = inc.reduce((t, e) => t + tripsOf(e), 0);

  // per app (include removed apps that still have entries in this period)
  const ids = [...new Set([...S.apps.map(a => a.id), ...list.map(e => e.app).filter(Boolean)])];
  let html = ids.map(id => {
    const ai = sum(inc.filter(e => e.app === id)), ae = sum(exp.filter(e => e.app === id));
    const trips = inc.filter(e => e.app === id).reduce((t, e) => t + tripsOf(e), 0);
    const color = appById(id)?.color || '#888';
    return `<div class="card appCard"><div class="head"><span><i class="dot" style="background:${color}"></i>${esc(appName(id))}</span>
      <span class="${ai - ae < 0 ? 'neg' : ''}">${mvr(ai - ae)}</span></div>
      <div class="nums"><div><div class="lbl">Income</div><span class="pos">${fmt(ai)}</span></div>
      <div><div class="lbl">Expenses</div><span class="neg">${fmt(ae)}</span></div>
      <div><div class="lbl">Trips</div>${trips}${trips && ai ? ` <span class="muted">· ${fmt(ai / trips)}/trip</span>` : ''}</div></div></div>`;
  }).join('');
  const shared = sum(exp.filter(e => !e.app));
  if (shared) html += `<div class="card appCard"><div class="head"><span><i class="dot" style="background:#999"></i>Shared expenses</span><span class="neg">${mvr(-shared)}</span></div>
    <div class="muted" style="margin-top:6px">Costs for both apps, like fuel. Included in the net profit above.</div></div>`;
  $('#perApp').innerHTML = html;

  // per route
  const rt = {};
  inc.forEach(e => { const k = routeName(e.route) || 'No route chosen'; rt[k] = rt[k] || [0, 0]; rt[k][0] += tripsOf(e); rt[k][1] += e.amount; });
  const rr = Object.entries(rt).sort((a, b) => b[1][0] - a[1][0]);
  $('#perRoute').innerHTML = rr.length ? rr.map(([n, [c, v]]) => `<div class="routeRow"><span>${esc(n)}</span><span><span class="muted">${c} trip${c > 1 ? 's' : ''} · </span><b class="pos">${fmt(v)}</b></span></div>`).join('') : '<div class="muted">No trips in this period.</div>';

  // per category
  const cats = {};
  exp.forEach(e => cats[e.cat] = (cats[e.cat] || 0) + e.amount);
  const rows = Object.entries(cats).sort((a, b) => b[1] - a[1]);
  $('#perCat').innerHTML = rows.length ? rows.map(([c, v]) => `<div class="catRow"><div class="t"><span>${esc(catName(c))}</span><b>${fmt(v)}</b></div>
    <div class="bar"><i style="width:${(v / E * 100).toFixed(1)}%"></i></div></div>`).join('') : '<div class="muted">No expenses in this period.</div>';

  $('#periodList').innerHTML = list.length ? listHtml(list, period !== 'day') : '<div class="empty">Nothing logged yet.<br>Tap <b>Add</b> to record a fare or an expense.</div>';
}

// ---------- list rendering ----------
function itemHtml(e) {
  const isInc = e.type === 'income';
  const title = isInc ? appName(e.app) : catName(e.cat);
  const sub = isInc ? [routeName(e.route) || 'Trip', e.trips > 1 ? `${e.trips} trips` : '', e.note].filter(Boolean).join(' · ')
    : [appName(e.app), e.note].filter(Boolean).join(' · ');
  const color = isInc ? (appById(e.app)?.color || '#888') : CAT_COLOR;
  return `<button class="item" data-id="${e.id}"><span class="ic" style="background:${color}">${esc(title.charAt(0).toUpperCase())}</span>
    <span class="mid"><b>${esc(title)}</b><small>${esc(sub)}</small></span>
    <span class="amt ${isInc ? 'pos' : 'neg'}">${isInc ? '+' : '−'}${fmt(e.amount)}</span></button>`;
}
function listHtml(list, group) {
  const sorted = [...list].sort((a, b) => b.date.localeCompare(a.date) || b.ts - a.ts);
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
  const it = ev.target.closest('.item'); if (it) openEdit(it.dataset.id);
});

let filter = 'all';
$$('#histFilter button').forEach(b => b.onclick = () => {
  filter = b.dataset.f; $$('#histFilter button').forEach(x => x.classList.toggle('on', x === b)); renderHistory();
});
function renderHistory() {
  const list = S.entries.filter(e => filter === 'all' || e.type === filter);
  $('#historyList').innerHTML = list.length ? listHtml(list, true) : '<div class="empty">No entries yet.</div>';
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
  let h = '<button class="blank" tabindex="-1"></button>'.repeat(lead);
  for (let d = 1; d <= days; d++) {
    const k = prefix + pad(d), v = by[k];
    h += `<button data-day="${k}" class="${k === t ? 'today' : ''} ${v ? 'has' : ''}"><span class="d">${d}</span>${v?.i ? `<small class="pos">${short(v.i)}</small>` : ''}${v?.x ? `<small class="neg">${short(v.x)}</small>` : ''}</button>`;
  }
  $('#calGrid').innerHTML = h;
  $$('#calGrid button[data-day]').forEach(b => b.onclick = () => {
    period = 'day'; anchor = parse(b.dataset.day);
    $$('#periodSeg button').forEach(x => x.classList.toggle('on', x.dataset.p === 'day')); show('home');
  });
  const vals = Object.values(by);
  const I = vals.reduce((a, v) => a + v.i, 0), X = vals.reduce((a, v) => a + v.x, 0);
  $('#calTotals').innerHTML = `<div class="lbl">Month net profit</div><div class="big">${mvr(I - X)}</div>
    <div class="row3"><div><div class="lbl">Income</div><div class="pos">${fmt(I)}</div></div><div><div class="lbl">Expenses</div><div class="neg">${fmt(X)}</div></div><div><div class="lbl">Days driven</div><div>${vals.filter(v => v.i).length}</div></div></div>`;
}
$('#calPrev').onclick = () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderCalendar(); };
$('#calNext').onclick = () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderCalendar(); };

// ---------- form ----------
let fType = 'income', fApp = null, fCat = null, fExpApp = '', fRoute = null;
function chips(el, items, sel, onPick) {
  el.innerHTML = items.map(i => `<button type="button" data-id="${esc(i.id)}" class="${i.id === sel ? 'on' : ''}">${esc(i.name)}</button>`).join('');
  el.querySelectorAll('button').forEach(b => b.onclick = () => { onPick(b.dataset.id); el.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
}
function drawForm() {
  $$('#typeSeg button').forEach(b => b.classList.toggle('on', b.dataset.t === fType));
  $('#incomeFields').hidden = fType !== 'income';
  $('#expenseFields').hidden = fType !== 'expense';
  $('#noteWrap').hidden = fType !== 'expense';
  chips($('#appChips'), S.apps, fApp, v => fApp = v);
  chips($('#routeChips'), S.routes, fRoute, v => fRoute = v);
  chips($('#catChips'), S.cats, fCat, v => fCat = v);
  chips($('#expAppChips'), [{ id: '', name: 'Shared / both' }, ...S.apps], fExpApp, v => fExpApp = v);
}
$$('#typeSeg button').forEach(b => b.onclick = () => { fType = b.dataset.t; drawForm(); });

function resetForm() {
  $('#entryForm').reset(); $('#editId').value = '';
  $('#date').value = today();
  fType = 'income';
  fApp = S.entries.filter(e => e.type === 'income').sort((a, b) => b.ts - a.ts)[0]?.app || S.apps[0]?.id || null;
  if (!appById(fApp)) fApp = S.apps[0]?.id || null;
  fCat = S.cats[0]?.id || null; fExpApp = ''; fRoute = null;
  $('#saveBtn').textContent = 'Save';
  $('#cancelEdit').hidden = $('#deleteBtn').hidden = true;
  drawForm();
}
function openEdit(id) {
  const e = S.entries.find(x => x.id === id); if (!e) return;
  $('#editId').value = id; fType = e.type;
  $('#amount').value = e.amount; $('#date').value = e.date;
  $('#note').value = e.note || '';
  if (e.type === 'income') { fApp = e.app; fRoute = e.route || null; } else { fCat = e.cat; fExpApp = e.app || ''; }
  $('#saveBtn').textContent = 'Save changes';
  $('#cancelEdit').hidden = $('#deleteBtn').hidden = false;
  drawForm(); show('add');
}
$('#entryForm').onsubmit = ev => {
  ev.preventDefault();
  const amount = parseFloat($('#amount').value);
  if (!(amount > 0)) return toast('Enter an amount');
  if (fType === 'income' && !fApp) return toast('Pick a ride app');
  if (fType === 'expense' && !fCat) return toast('Pick an expense type');
  const id = $('#editId').value;
  const prev = S.entries.find(x => x.id === id);
  const entry = {
    id: id || uid(), type: fType, amount: Math.round(amount * 100) / 100, date: $('#date').value || today(),
    app: fType === 'income' ? fApp : fExpApp, ts: prev?.ts || Date.now(),
  };
  if (fType === 'income') {
    if (fRoute) entry.route = fRoute;
    if (prev?.trips) entry.trips = prev.trips; // keep counts from older entries
    if (prev?.note) entry.note = prev.note;
  } else { entry.cat = fCat; const n = $('#note').value.trim(); if (n) entry.note = n; }
  if (prev) Object.keys(prev).forEach(k => delete prev[k]), Object.assign(prev, entry); else S.entries.push(entry);
  save();
  toast(prev ? 'Updated' : (fType === 'income' ? `+${fmt(amount)} saved` : `−${fmt(amount)} saved`));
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
  const used = (field, id) => S.entries.some(e => e[field] === id);
  $('#appsEdit').innerHTML = S.apps.map(a => `<li><span><i class="dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px;background:${a.color}"></i>${esc(a.name)}</span><button data-app="${a.id}">Remove</button></li>`).join('');
  $('#catsEdit').innerHTML = S.cats.map(c => `<li><span>${esc(c.name)}</span><button data-cat="${c.id}">Remove</button></li>`).join('');
  $$('#appsEdit button').forEach(b => b.onclick = () => {
    if (S.apps.length <= 1) return toast('Keep at least one app');
    if (used('app', b.dataset.app) && !confirm('This app has entries. Remove it from the list anyway? Old entries are kept.')) return;
    S.apps = S.apps.filter(a => a.id !== b.dataset.app); save(); renderSettings();
  });
  $$('#catsEdit button').forEach(b => b.onclick = () => {
    if (S.cats.length <= 1) return toast('Keep at least one type');
    if (used('cat', b.dataset.cat) && !confirm('This type has entries. Remove it anyway? Old entries will show as "Other".')) return;
    S.cats = S.cats.filter(c => c.id !== b.dataset.cat); save(); renderSettings();
  });
  $('#routesEdit').innerHTML = S.routes.map(r => `<li><span>${esc(r.name)}</span><button data-route="${r.id}">Remove</button></li>`).join('');
  $$('#routesEdit button').forEach(b => b.onclick = () => {
    if (used('route', b.dataset.route) && !confirm('Some trips use this route. Remove it anyway? Those trips will show without a route.')) return;
    S.routes = S.routes.filter(r => r.id !== b.dataset.route); save(); renderSettings();
  });
  $('#themePick').innerHTML = THEMES.map(t => `<button data-theme-id="${t.id}" class="${t.id === (S.theme || 'lagoon') ? 'on' : ''}"><div class="sw">${t.c.map(c => `<i style="background:${c}"></i>`).join('')}</div>${t.name}</button>`).join('');
  $$('#themePick button').forEach(b => b.onclick = () => { S.theme = b.dataset.themeId; save(); applyTheme(); renderSettings(); });
  $$('#weekSeg button').forEach(b => b.classList.toggle('on', +b.dataset.w === S.weekStart));
  $('#lastBackup').textContent = S.lastBackup ? `Last backup: ${new Date(S.lastBackup).toLocaleString()}` : 'No backup saved yet.';
}
$('#addAppForm').onsubmit = ev => {
  ev.preventDefault(); const n = $('#newApp').value.trim(); if (!n) return;
  S.apps.push({ id: uid(), name: n, color: COLORS[S.apps.length % COLORS.length] }); $('#newApp').value = ''; save(); renderSettings(); toast('App added');
};
$('#addRouteForm').onsubmit = ev => {
  ev.preventDefault(); const n = $('#newRoute').value.trim(); if (!n) return;
  S.routes.push({ id: uid(), name: n }); $('#newRoute').value = ''; save(); renderSettings(); toast('Route added');
};
$('#addCatForm').onsubmit = ev => {
  ev.preventDefault(); const n = $('#newCat').value.trim(); if (!n) return;
  S.cats.push({ id: uid(), name: n }); $('#newCat').value = ''; save(); renderSettings(); toast('Type added');
};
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
  const rows = [['Date', 'Type', 'Ride app', 'Trip details', 'Expense type', 'Amount (MVR)', 'Trips', 'Note']];
  [...S.entries].sort((a, b) => a.date.localeCompare(b.date)).forEach(e =>
    rows.push([e.date, e.type, appName(e.app), routeName(e.route), e.type === 'expense' ? catName(e.cat) : '', e.amount.toFixed(2), tripsOf(e) || '', e.note]));
  download(`fareflow-${today()}.csv`, rows.map(r => r.map(q).join(',')).join('\r\n'), 'text/csv');
};
$('#importFile').onchange = ev => {
  const f = ev.target.files[0]; if (!f) return;
  f.text().then(t => {
    const d = JSON.parse(t);
    if (!Array.isArray(d.entries) || !Array.isArray(d.apps) || !Array.isArray(d.cats)) throw new Error('bad');
    if (!confirm(`Restore ${d.entries.length} entries from this backup? This replaces what is on this phone now.`)) return;
    S = Object.assign(defaults(), { entries: d.entries, apps: d.apps, cats: d.cats, routes: Array.isArray(d.routes) ? d.routes : defaults().routes, theme: d.theme || S.theme, weekStart: d.weekStart ?? 0, lastBackup: d.lastBackup ?? null });
    save(); applyTheme(); renderSettings(); toast('Backup restored');
  }).catch(() => toast('That file is not a FareFlow backup')).finally(() => ev.target.value = '');
};

// ---------- start ----------
resetForm();
show('home');
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
})();
