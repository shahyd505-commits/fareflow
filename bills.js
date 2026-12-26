/* FareFlow bills: a receipt picture for one ride, or an A4 PDF invoice for one or more rides.
   A ride's bill lives on its entry (entry.bill), so it syncs with the ride and keeps its number when sent again.
   Rides on the same invoice share its number. Everything is drawn on this phone; nothing is uploaded. */
(() => {
'use strict';
const FF = window.FF;
const { esc, toast, fmt, dur, iso, parse, addDays, nice, routeName, splitRoute, isHourly } = FF;
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PAY = { cash: 'Cash', bank: 'Bank transfer', due: 'Not paid yet' };
const FULL = { 'PH 1': 'Hulhumalé PH 1', 'PH 2': 'Hulhumalé PH 2', 'T 1': 'Airport T 1', 'T 2': 'Airport T 2', 'T 3': 'Airport T 3' };
const pad = n => String(n).padStart(2, '0');

// ---------- bill data ----------
const byId = id => FF.S.entries.find(e => e.id === id);
const canBill = e => e?.type === 'income' && !e.bonus;
const billNo = b => (b.k === 'I' ? 'INV-' : 'FF-') + String(b.no).padStart(4, '0');
const ridesOf = e => e.bill.k === 'I' ? FF.S.entries.filter(x => x.bill?.k === 'I' && x.bill.no === e.bill.no) : [e];
const total = list => list.reduce((t, e) => t + e.amount, 0);
const whenKey = e => (e.bill?.date || e.date) + (e.bill?.time || '');
const dateText = (k, year = true) => { const d = parse(k); return `${d.getDate()} ${MONTHS[d.getMonth()]}${year ? ' ' + d.getFullYear() : ''}`; };
const timeText = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`; };

// Entries are filed under the day the shift started, but a customer needs the real date.
// The time an entry was logged is a good guess for the ride, unless it was logged on some later day.
function guessWhen(e) {
  const t = new Date(e.ts);
  // hourly trips know their start: the last time the clock showed it before the trip was logged
  if (e.start) { const [h, m] = e.start.split(':'); t.setHours(+h, +m, 0, 0); if (t > e.ts) t.setDate(t.getDate() - 1); }
  const k = iso(t);
  const near = e.ts > 1e12 && (k === e.date || (e.shift && k === iso(addDays(parse(e.date), 1))));
  return near ? { date: k, time: `${pad(t.getHours())}:${pad(t.getMinutes())}` } : { date: e.date, time: e.start || '' };
}
// Routes work both ways, so the bill holds which way this ride went.
function placesOf(e, rev) {
  const p = !isHourly(e) && splitRoute(routeName(e.route));
  return p ? (rev ? [p[1], p[0]] : p) : null;
}
const place = p => FULL[p] || p;
const twoWay = e => { const p = placesOf(e); return !!p && p[0] !== p[1]; };
const kindText = e => isHourly(e) ? 'Hourly hire' : e.preorder ? 'Pre-booked trip' : e.trips > 1 ? `${e.trips} trips` : 'Trip';
const hourlyLine = e => `${dur(e.mins * 60000)} × ${fmt(e.rate)} per hour`;
function rideText(e, rev, trip) {
  const p = placesOf(e, rev);
  return p ? `${place(p[0])} to ${place(p[1])}` : isHourly(e) ? 'Hourly hire' : routeName(e.route) || trip || '';
}
// The next number is one more than any used before, also when a billed ride was deleted.
function nextNo(k) {
  const used = FF.S.entries.reduce((m, e) => e.bill?.k === k ? Math.max(m, e.bill.no) : m, 0);
  return Math.max(used, FF.S.billing?.[k] || 0) + 1;
}
function me() {
  let p = null; try { p = JSON.parse(localStorage.getItem('fareflow.profile')); } catch { /* phone-only */ }
  const m = p?.mobile || '';
  return { name: p?.full_name || '', car: [p?.vehicle_color, p?.vehicle_model].filter(Boolean).join(' '), plate: p?.vehicle_number || '',
    mobile: m.startsWith('+960') ? `${m.slice(4, 7)} ${m.slice(7)}` : m };
}
const account = () => { const b = FF.S.billing || {}; return { name: b.accName || me().name, no: b.accNo || '' }; };

// ---------- form ----------
let F = null; // the bill being filled in
function openForm(id) {
  const e = byId(id); if (!canBill(e)) return;
  const b = e.bill, w = guessWhen(e), acc = account();
  F = { id, k: b?.k || 'R', cust: b?.cust || '', addr: b?.addr || '', pay: b?.pay || 'cash', date: b?.date || w.date, time: b ? b.time || '' : w.time,
    rev: new Map(), trip: b?.trip || '', picked: new Set([id]), accName: acc.name, accNo: acc.no, more: false };
  if (b?.k === 'I') ridesOf(e).forEach(x => F.picked.add(x.id));
  FF.S.entries.forEach(x => x.bill && F.rev.set(x.id, !!x.bill.rev));
  drawForm();
}
function drawForm() {
  const e = byId(F.id); if (!e) return FF.closeReport();
  const inv = F.k === 'I', p = placesOf(e);
  const mine = x => x.bill?.k === 'I' && e.bill?.k === 'I' && x.bill.no === e.bill.no;
  const others = inv ? FF.S.entries.filter(x => canBill(x) && x.id !== e.id && (!x.bill || mine(x))).sort((a, b) => b.date.localeCompare(a.date) || b.ts - a.ts) : [];
  const shown = F.more ? others.slice(0, 100) : others.filter(x => F.picked.has(x.id));
  const dir = rev => `<button type="button" data-rev="${+rev}" class="${!!F.rev.get(e.id) === rev ? 'on' : ''}">${esc(rideText(e, rev))}</button>`;
  const row = x => { const on = F.picked.has(x.id), r = !!F.rev.get(x.id);
    return `<div class="bRide"><button type="button" class="bPick ${on ? 'on' : ''}" role="checkbox" aria-checked="${on}" data-pick="${esc(x.id)}"><i></i><span><b>${esc(rideText(x, r) || kindText(x))}</b><small>${nice(parse(x.bill?.date || guessWhen(x).date))} · ${esc(isHourly(x) ? hourlyLine(x) : kindText(x))}</small></span><em>${fmt(x.amount)}</em></button>
      ${on && twoWay(x) ? `<button type="button" class="link" data-swap="${esc(x.id)}">Swap direction</button>` : ''}</div>`; };
  const sum = total([e, ...others.filter(x => F.picked.has(x.id))]);
  FF.openReport(`${kindText(e)} · MVR ${fmt(e.amount)}`, 'Make a bill', `<form id="billForm" autocomplete="off">
    <div class="seg big" id="billKind"><button type="button" data-k="R" class="${inv ? '' : 'on'}">Receipt</button><button type="button" data-k="I" class="${inv ? 'on' : ''}">Invoice</button></div>
    <p class="muted bHint">${inv ? 'An A4 PDF for companies. It can list several rides.' : 'A picture for one ride, easy to send in a chat.'}</p>
    <label>Customer name${inv ? '' : ' (optional)'}<input type="text" id="bCust" maxlength="60" value="${esc(F.cust)}"></label>
    ${inv ? `<label>Customer address (optional)<input type="text" id="bAddr" maxlength="80" value="${esc(F.addr)}"></label>` : ''}
    ${twoWay(e) ? `<div class="lbl">Direction</div><div class="chips" id="bDir">${dir(false)}${dir(true)}</div>` : ''}
    ${!p && !isHourly(e) && !routeName(e.route) ? `<label>Trip (optional)<input type="text" id="bTrip" maxlength="60" placeholder="e.g. Malé to Hulhumalé" value="${esc(F.trip)}"></label>` : ''}
    <div class="bTwo"><label>Ride date<input type="date" id="bDate" value="${F.date}"></label><label>Ride time (optional)<input type="time" id="bTime" value="${F.time}"></label></div>
    <div class="lbl">Paid by</div><div class="chips" id="bPay">${Object.entries(PAY).map(([k, t]) => `<button type="button" data-pay="${k}" class="${F.pay === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    ${F.pay === 'due' ? `<div class="bTwo"><label>Your account name<input type="text" id="bAccName" maxlength="60" value="${esc(F.accName)}"></label><label>Account number<input type="text" inputmode="numeric" id="bAccNo" maxlength="30" value="${esc(F.accNo)}"></label></div><p class="muted bHint">Shown on the bill so the customer can pay you. Leave the number empty to hide it.</p>` : ''}
    ${inv ? `<div class="lbl">Other rides on this invoice</div>${shown.length ? `<div class="bRides">${shown.map(row).join('')}</div>` : F.more ? '<p class="muted bHint">No other rides without a bill.</p>' : ''}
      ${F.more ? '' : '<button type="button" class="ghost" id="bMore">Add more rides</button>'}
      <div class="kv bSum"><span>${F.picked.size} ride${F.picked.size > 1 ? 's' : ''}</span><b>MVR ${fmt(sum)}</b></div>` : ''}
    <button class="primary" type="submit">See the bill</button></form>`);
  const again = () => { const y = $('#rContent').scrollTop; read(); drawForm(); $('#rContent').scrollTop = y; };
  const on = (sel, f) => $$(sel).forEach(b => b.onclick = () => { read(); f(b.dataset); again(); });
  on('#billKind button', d => F.k = d.k);
  on('#bDir button', d => F.rev.set(e.id, d.rev === '1'));
  on('#bPay button', d => F.pay = d.pay);
  on('#bMore', () => F.more = true);
  on('[data-pick]', d => F.picked.has(d.pick) ? F.picked.delete(d.pick) : F.picked.add(d.pick));
  on('[data-swap]', d => F.rev.set(d.swap, !F.rev.get(d.swap)));
  $('#billForm').onsubmit = ev => { ev.preventDefault(); read(); saveBill(); };
}
function read() {
  const get = (id, k) => { const i = $(id); if (i) F[k] = i.value.trim(); };
  get('#bCust', 'cust'); get('#bAddr', 'addr'); get('#bTrip', 'trip'); get('#bDate', 'date'); get('#bTime', 'time'); get('#bAccName', 'accName'); get('#bAccNo', 'accNo');
}
function saveBill() {
  const e = byId(F.id); if (!e) return FF.closeReport();
  if (F.k === 'I' && !F.cust) return toast('Enter the customer name');
  if (!F.date) return toast('Pick the ride date');
  const old = e.bill, same = old?.k === F.k, no = same ? old.no : nextNo(F.k);
  const base = { k: F.k, no, pay: F.pay, issued: same ? old.issued : iso(new Date()), ...(F.cust ? { cust: F.cust } : {}), ...(F.k === 'I' && F.addr ? { addr: F.addr } : {}) };
  const put = (x, date, time, trip) => { x.bill = { ...base, date, ...(time ? { time } : {}), ...(F.rev.get(x.id) ? { rev: true } : {}), ...(trip ? { trip } : {}) }; };
  if (F.k === 'I') {
    if (same) ridesOf(e).forEach(x => { if (!F.picked.has(x.id)) delete x.bill; });
    FF.S.entries.forEach(x => {
      if (x === e || !F.picked.has(x.id) || !canBill(x) || (x.bill && !(x.bill.k === 'I' && x.bill.no === no))) return;
      const w = x.bill || guessWhen(x); put(x, w.date, w.time, x.bill?.trip);
    });
  }
  put(e, F.date, F.time, F.trip);
  FF.S.billing = { ...(FF.S.billing || {}), [F.k]: Math.max(no, FF.S.billing?.[F.k] || 0), ...(F.pay === 'due' ? { accName: F.accName, accNo: F.accNo } : {}) };
  FF.save(); FF.refresh(); preview(e.id);
}

// ---------- drawing ----------
const INK = '#151b1a', GREY = '#5f6764', LINE = '#e5e2da';
const FONT = '"Inter",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
function pen(c) {
  const font = (size, weight = 400) => { c.font = `${weight} ${size}px ${FONT}`; };
  const width = (s, size, w) => { font(size, w); return c.measureText(s).width; };
  // One line of text, shrunk and then cut short when it does not fit.
  function text(s, x, y, size, { w = 400, color = INK, right = false, max = 1e4 } = {}) {
    let z = size; s = String(s);
    while (z > size * 0.72 && width(s, z, w) > max) z -= 0.5;
    if (width(s, z, w) > max) { while (s && c.measureText(s + '…').width > max) s = s.slice(0, -1); s += '…'; }
    c.fillStyle = color; c.textAlign = right ? 'right' : 'left'; c.fillText(s, x, y);
    return c.measureText(s).width;
  }
  const line = (x1, x2, y) => { c.fillStyle = LINE; c.fillRect(x1, y, x2 - x1, 1); };
  function box(x, y, w, h, r, color) { c.fillStyle = color; c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.fill(); }
  return { text, line, box, width };
}
function sheet(w, h, scale) {
  const cv = document.createElement('canvas'); cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
  const c = cv.getContext('2d'); c.scale(scale, scale); return [cv, c];
}
const theme = () => (FF.THEMES.find(t => t.id === FF.S.theme) || FF.THEMES[0]).c;
const toBlob = (cv, type, q) => new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(new Error('Could not draw the bill')), type, q));

function drawReceipt(e) {
  const b = e.bill, d = me(), acc = account(), [brand, accent] = theme(), due = b.pay === 'due';
  const p = placesOf(e, b.rev), W = 360, L = 36, R = W - 36, M = R - L;
  const rows = [b.cust && ['Customer', b.cust], due ? ['Payment', PAY.due] : ['Paid by', PAY[b.pay]], due && acc.no && ['Pay to', acc.name], due && acc.no && ['Account', acc.no]].filter(Boolean);
  const who = [[d.car, d.plate].filter(Boolean).join(' · '), d.mobile].filter(Boolean);
  const extra = !p && !isHourly(e) && rideText(e, b.rev, b.trip);
  const mid = p ? 104 : isHourly(e) ? 62 : extra ? 28 : 0;
  const H = 16 + 142 + 40 + mid + 14 + rows.length * 23 + 14 + (d.name || who.length ? 14 + (d.name ? 20 : 0) + who.length * 19 : 0) + 12 + 16;
  const [cv, c] = sheet(W, H, 3), { text, line, box, width } = pen(c);
  c.fillStyle = '#e9e7e0'; c.fillRect(0, 0, W, H);
  box(16, 16, W - 32, H - 32, 20, '#fff');
  c.save(); c.beginPath(); c.rect(16, 16, W - 32, 142); c.clip(); box(16, 16, W - 32, 190, 20, brand); c.restore();
  text(`Receipt ${billNo(b)}`, L, 49, 13, { w: 600, color: '#fff' });
  const tag = due ? 'To be paid' : 'Paid', tw = width(tag, 12.5, 700) + 22;
  box(R - tw, 33, tw, 24, 12, due ? '#fff' : accent); text(tag, R - tw + 11, 49.5, 12.5, { w: 700, color: due ? '#a63e2a' : '#2a1d00' });
  const cur = text('MVR', L, 108, 15, { w: 600, color: '#fff' });
  text(fmt(e.amount), L + cur + 7, 108, 40, { w: 750, color: '#fff', max: M - cur - 7 });
  text([nice(parse(b.date)) + ' ' + b.date.slice(0, 4), timeText(b.time)].filter(Boolean).join(' · '), L, 136, 13.5, { color: '#fff' });
  let y = 184; text(kindText(e), L, y, 14, { w: 700 }); y += 14;
  if (p) {
    [[p[0], 'Pick-up'], [p[1], 'Drop-off']].forEach(([n, role], i) => {
      const t = FF.TERMINALS[n], yy = y + 16 + i * 48;
      c.beginPath(); c.arc(L + 6, yy - 5, i ? 6 : 4.4, 0, 7); if (i) { c.fillStyle = accent; c.fill(); } else { c.strokeStyle = brand; c.lineWidth = 3.2; c.stroke(); }
      text(place(n), L + 24, yy, 16, { w: 700, max: M - 24 }); text(role + (t ? ` · ${t} Terminal` : ''), L + 24, yy + 18, 12, { color: GREY });
    });
  } else if (isHourly(e)) {
    text(dur(e.mins * 60000), L, y + 26, 20, { w: 700 }); text(e.start ? `${timeText(e.start)} – ${timeText(e.end)}` : 'Time taken', L, y + 44, 12, { color: GREY });
    text(fmt(e.rate), L + M / 2, y + 26, 20, { w: 700, max: M / 2 }); text('MVR per hour', L + M / 2, y + 44, 12, { color: GREY });
  } else if (extra) text(extra, L, y + 14, 15, { w: 600, max: M });
  y += mid + 6; line(L, R, y); y += 8;
  rows.forEach(([k, v]) => { const kw = text(k, L, y + 15, 13, { color: GREY }); text(v, R, y + 15, 13, { w: 700, right: true, max: M - kw - 14 }); y += 23; });
  if (d.name || who.length) {
    y += 10; line(L, R, y); y += 8;
    if (d.name) { text(d.name, L, y + 15, 14, { w: 700, max: M }); y += 20; }
    who.forEach(s => { text(s, L, y + 14, 13, { color: GREY, max: M }); y += 19; });
  }
  return cv;
}

function drawInvoice(e) {
  const list = ridesOf(e).sort((a, b) => whenKey(a).localeCompare(whenKey(b)) || a.ts - b.ts), b = e.bill, d = me(), acc = account(), [brand] = theme();
  const W = 595, H = 842, L = 44, R = W - 44, pages = [];
  let c, k, y;
  const head = () => { k.box(L, y, R - L, 26, 0, brand); k.text('Date', L + 10, y + 17, 11.5, { w: 700, color: '#fff' }); k.text('Ride', L + 98, y + 17, 11.5, { w: 700, color: '#fff' }); k.text('Amount (MVR)', R - 10, y + 17, 11.5, { w: 700, color: '#fff', right: true }); y += 26; };
  const page = () => { const [cv, cx] = sheet(W, H, 2.6); c = cx; k = pen(c); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); pages.push([cv, k]); y = 48; };
  page();
  k.text('Invoice', L, 74, 32, { w: 750, color: brand }); k.text(billNo(b), L, 95, 13, { color: GREY });
  [[d.name, 700], [[d.car, d.plate].filter(Boolean).join(', '), 400], [d.mobile, 400]].filter(x => x[0]).forEach(([s, w], i) => k.text(s, R, 62 + i * 19, 13, { w, right: true, max: 270 }));
  const col = (x, label, v, color = INK, max = 120) => { k.text(label, x, 146, 11.5, { color: GREY }); k.text(v, x, 165, 13.5, { w: 700, color, max }); };
  col(L, 'Billed to', b.cust || '–', INK, 240); if (b.addr) k.text(b.addr, L, 184, 12.5, { max: 240 });
  col(318, 'Invoice date', dateText(b.issued)); col(442, 'Status', b.pay === 'due' ? 'To be paid' : 'Paid', b.pay === 'due' ? '#a63e2a' : '#13704a');
  y = 212; head();
  const crossYear = list.some(x => x.bill.date.slice(0, 4) !== b.issued.slice(0, 4));
  list.forEach(x => {
    if (y + 46 > H - 60) { page(); head(); }
    const t = rideText(x, x.bill.rev, x.bill.trip), sub = isHourly(x) ? hourlyLine(x) : kindText(x);
    k.text(dateText(x.bill.date, crossYear), L + 10, y + 19, 12.5, { max: 80 }); if (x.bill.time) k.text(timeText(x.bill.time), L + 10, y + 35, 11, { color: GREY });
    k.text(t || sub, L + 98, y + 19, 12.5, { w: 700, max: 300 }); if (t) k.text(sub, L + 98, y + 35, 11.5, { color: GREY, max: 300 });
    k.text(fmt(x.amount), R - 10, y + 19, 12.5, { right: true, max: 95 });
    y += 45; k.line(L, R, y); y += 1;
  });
  const bank = b.pay === 'due' && acc.no;
  if (y + 60 + (bank ? 100 : 30) > H - 50) page();
  k.text(`${list.length} ride${list.length > 1 ? 's' : ''}`, 330, y + 24, 12.5, { color: GREY });
  k.text('Total', 330, y + 50, 17, { w: 750, color: brand }); k.text('MVR ' + fmt(total(list)), R - 10, y + 50, 17, { w: 750, color: brand, right: true, max: 160 }); y += 74;
  if (bank) {
    k.box(L, y, R - L, 78, 9, '#f4f3ef'); k.text('Pay by bank transfer', L + 16, y + 22, 11.5, { color: GREY });
    k.text(acc.name, L + 16, y + 42, 13, { w: 700, max: 460 }); k.text('Account ' + acc.no, L + 16, y + 61, 13, { max: 460 });
  } else if (b.pay !== 'due') k.text(`Paid by ${PAY[b.pay].toLowerCase()}`, L, y + 12, 12.5, { color: GREY });
  if (pages.length > 1) pages.forEach(([, q], i) => q.text(`${billNo(b)} · Page ${i + 1} of ${pages.length}`, R, H - 28, 10.5, { color: GREY, right: true }));
  return pages.map(p => p[0]);
}

// A PDF holding one full-page picture per page. Pictures keep every script readable without shipping fonts.
async function pdf(canvases) {
  const enc = new TextEncoder(), parts = [], at = []; let size = 0;
  const add = x => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); size += u.length; };
  const obj = (n, body, data) => { at[n] = size; add(`${n} 0 obj\n${body}\n`); if (data) { add('stream\n'); add(data); add('\nendstream\n'); } add('endobj\n'); };
  add('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${canvases.length} /Kids [${canvases.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  for (let i = 0; i < canvases.length; i++) {
    const cv = canvases[i], n = 3 + i * 3, jpg = new Uint8Array(await (await toBlob(cv, 'image/jpeg', 0.92)).arrayBuffer()), draw = enc.encode('q 595 0 0 842 0 0 cm /P Do Q');
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /P ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>`, jpg);
    obj(n + 2, `<< /Length ${draw.length} >>`, draw);
  }
  const start = size, count = at.length;
  add(`xref\n0 ${count}\n0000000000 65535 f \n${at.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

// ---------- preview, share and save ----------
// The bill as plain text, for Android app versions that cannot send files.
function asText(e) {
  const b = e.bill, d = me(), acc = account(), list = ridesOf(e).sort((x, z) => whenKey(x).localeCompare(whenKey(z)));
  return [`${b.k === 'I' ? 'Invoice' : 'Receipt'} ${billNo(b)}`, b.cust && `Customer: ${b.cust}`, '',
    ...list.map(x => [[dateText(x.bill.date), timeText(x.bill.time)].filter(Boolean).join(' '), rideText(x, x.bill.rev, x.bill.trip) || kindText(x), isHourly(x) && hourlyLine(x), `MVR ${fmt(x.amount)}`].filter(Boolean).join(', ')), '',
    `Total: MVR ${fmt(total(list))}`, b.pay === 'due' ? 'To be paid' : `Paid by ${PAY[b.pay].toLowerCase()}`, b.pay === 'due' && acc.no && `Account: ${acc.name}, ${acc.no}`, '',
    [d.name, d.plate, d.mobile].filter(Boolean).join(', ')].filter(x => x !== false && x !== undefined && x !== '' || x === '').join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
let shownUrl = null;
async function preview(id) {
  const e = byId(id); if (!e?.bill) return;
  const inv = e.bill.k === 'I', canvases = inv ? drawInvoice(e) : [drawReceipt(e)];
  const name = `${inv ? 'Invoice' : 'Receipt'} ${billNo(e.bill)}.${inv ? 'pdf' : 'png'}`;
  let file;
  try { const blob = inv ? await pdf(canvases) : await toBlob(canvases[0], 'image/png'); file = new File([blob], name, { type: blob.type }); }
  catch { return toast('Could not make the bill. Try again.'); }
  // The first Android app version can only save text files.
  const oldApp = !!window.FareFlowAndroid && !window.FareFlowAndroid.shareFile;
  const canShare = !oldApp && !!navigator.canShare?.({ files: [file] });
  FF.openReport(`${inv ? 'Invoice' : 'Receipt'} ${billNo(e.bill)}`, 'Ready to send', `<div class="bPages" id="bPages"></div>
    ${oldApp ? '<p class="gateNote">Update the FareFlow app to send this as a picture or PDF. Until then you can send it as a message.</p><button type="button" class="primary" id="bText">Send as WhatsApp message</button>'
      : `${canShare ? '<button type="button" class="primary" id="bShare">Share</button>' : ''}<button type="button" class="${canShare ? 'ghost' : 'primary'}" id="bSave">Save to phone</button>`}
    <button type="button" class="ghost" id="bEdit">Edit bill</button>`);
  canvases.forEach(cv => { cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', name); $('#bPages').append(cv); });
  $('#bEdit').onclick = () => openForm(id);
  if ($('#bText')) $('#bText').onclick = () => { location.href = 'https://wa.me/?text=' + encodeURIComponent(asText(e)); };
  if ($('#bShare')) $('#bShare').onclick = () => navigator.share({ files: [file] }).catch(err => { if (err?.name !== 'AbortError') toast('Could not share. Try Save to phone.'); });
  if ($('#bSave')) $('#bSave').onclick = () => {
    if (shownUrl) URL.revokeObjectURL(shownUrl);
    shownUrl = URL.createObjectURL(file);
    const a = document.createElement('a'); a.href = shownUrl; a.download = name; document.body.append(a); a.click(); a.remove();
    if (!window.FareFlowAndroid) toast('Bill saved');
  };
}

window.FFBills = {
  canBill,
  // Open a ride's bill: the finished one, or the form for a new one.
  open(id) { const e = byId(id); if (e?.bill) preview(id); else openForm(id); },
  label: e => e.bill ? `${billNo(e.bill)} <em>${e.bill.pay === 'due' ? 'to be paid' : 'paid'}</em>` : '',
};
})();
