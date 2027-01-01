/* Trips logged with the floating Start and End buttons of the Android app.
   Takes them over from the phone, names their places, and draws the "Trip button" card in Settings.
   app.js shows them on the fare form; cloud.js syncs them. A trip: { id, s, e, from, to, dev }, places as { lat, lng, acc, p }. */
(() => {
'use strict';
const FF = window.FF, phone = window.FareFlowAndroid;
if (!FF) return;
const $ = s => document.querySelector(s);

// Built-in places, r in metres. Terminals from OpenStreetMap; the PH 1 / PH 2 border is an estimate.
// Where these are wrong, the driver's own picks teach the app (see learn).
const SEEDS = [
  ['Malé', 4.1755, 73.5093, 900], ['Malé', 4.1735, 73.5020, 700], ['Malé', 4.1765, 73.5175, 700],
  ['PH 1', 4.2070, 73.5390, 900], ['PH 1', 4.2125, 73.5400, 900], ['PH 1', 4.2180, 73.5410, 900],
  ['PH 2', 4.2280, 73.5430, 900], ['PH 2', 4.2360, 73.5460, 900], ['PH 2', 4.2440, 73.5485, 900],
  ['T 1', 4.1888, 73.5274, 350], ['T 2', 4.1903, 73.5273, 350], ['T 3', 4.1911, 73.5345, 350],
].map(([p, lat, lng, r]) => ({ p, lat, lng, r }));
const sendPlaces = () => phone?.setPlaces?.(JSON.stringify([...(FF.S.spots || []).map(x => ({ ...x, r: 150, own: true })), ...SEEDS]));

// The driver saved a trip with a different route than the places we guessed: remember the end that was wrong.
function learn(t, route) {
  const r = FF.splitRoute(route || ''); if (!r) return;
  const [a, b] = r, f = t.from?.p, g = t.to?.p;
  if ((f === a && g === b) || (f === b && g === a)) return;
  let fix = null; // [which end, right name]
  if (f === a) fix = ['to', b]; else if (f === b) fix = ['to', a]; else if (g === a) fix = ['from', b]; else if (g === b) fix = ['from', a];
  else if (a === b) fix = ['from', a];
  const spot = fix && t[fix[0]]; if (!spot?.lat) return;
  spot.p = fix[1];
  FF.S.spots = [...(FF.S.spots || []), { p: fix[1], lat: spot.lat, lng: spot.lng }].slice(-40);
  sendPlaces();
}

// Take over what the phone logged. Trips stay on the phone until they are finished and saved here.
function fromPhone() {
  if (!phone?.trips || document.documentElement.classList.contains('gated')) return;
  const S = FF.S, { dev, trips } = JSON.parse(phone.trips()), taken = [];
  let changed = false;
  for (const { wait, ...t } of trips) {
    t.dev = dev;
    const used = S.entries.find(e => e.trip?.id === t.id), i = S.trips.findIndex(x => x.id === t.id);
    if (used) { // the fare was saved before the end location arrived
      for (const k of ['from', 'to']) if (t[k] && !used.trip[k]) { used.trip[k] = t[k]; changed = true; }
    } else if (i < 0) { S.trips.push(t); FF.tripStarted(t); changed = true; }
    else if (JSON.stringify(S.trips[i]) !== JSON.stringify(t)) { S.trips[i] = t; changed = true; }
    if (t.e && !wait) taken.push(t.id);
  }
  // A running trip that the phone no longer has was undone.
  const n = S.trips.length;
  S.trips = S.trips.filter(t => t.e || t.dev !== dev || trips.some(x => x.id === t.id));
  if (taken.length) phone.tripsTaken(JSON.stringify(taken));
  shiftTab(trips);
  if (changed || S.trips.length !== n) { FF.save(); FF.refresh(); } else card();
  const add = phone.tripToAdd?.();
  if (add && S.trips.some(t => t.id === add)) FF.addFromTrip(add);
}
// The floating buttons follow the shift: they show while the driver is online, and go away on a break and after the shift.
// Switching off ends running trips, so first the last trip has to end and get its end place.
const HIDDEN = 'fareflow.tabOnBreak', // we switched them off, not the driver: bring them back
  SHIFT = 'fareflow.tabShift',        // the shift they were shown for. "Turn off" in the notification lasts for that shift
  NEVER = 'fareflow.tabNever';        // switched off in Settings: a new shift leaves them off
const byShift = () => !!localStorage.getItem(HIDDEN);
function shiftTab(trips) {
  if (!phone?.tripTab || document.documentElement.classList.contains('gated')) return; // the page the phone opens out of sight can't switch them
  const { on, over, place } = JSON.parse(phone.tripTab()), shift = FF.S.online?.id;
  if (!shift || FF.onBreak()) {
    if (!on || !over || (trips || JSON.parse(phone.trips()).trips).some(t => !t.e || t.wait)) return;
    localStorage.setItem(HIDDEN, '1'); phone.setTripTab(false);
  } else if (document.visibilityState === 'visible') { // Android lets them start only while FareFlow is on screen
    const fresh = localStorage.getItem(SHIFT) !== shift && place && over && !localStorage.getItem(NEVER);
    localStorage.setItem(SHIFT, shift);
    if (!byShift() && (on || !fresh)) return;
    localStorage.removeItem(HIDDEN); if (!on) phone.setTripTab(true);
  } else return;
  card();
}
const forget = id => phone?.tripsTaken?.(JSON.stringify([id])); // deleted here: the phone must not hand it over again
function signOut() { // the next driver on this phone starts clean
  if (!phone?.trips) return;
  phone.tripsTaken(JSON.stringify(JSON.parse(phone.trips()).trips.map(t => t.id)));
  localStorage.removeItem(HIDDEN); localStorage.setItem(NEVER, '1');
  phone.setTripTab?.(false);
}

// The floating buttons wear the colours of the app's theme.
function look() {
  const css = getComputedStyle(document.documentElement), c = n => css.getPropertyValue(n).trim();
  phone?.setTripLook?.(JSON.stringify({ brand: c('--brand'), deep: c('--deep'), accent: c('--brand2') }));
}

// ---------- Settings ----------
const SIZES = [[80, 'Small'], [100, 'Normal'], [125, 'Large']];
const lookCard = p => `<div class="tabLook">
    <div class="tabDemo" aria-hidden="true"><div class="tabMini" id="tabMini" style="--k:${p.size / 100};opacity:${p.opacity / 100}"><i></i><b class="go">Start</b><b class="end">End</b><small>8 min</small></div></div>
    <div class="lbl">Size</div>
    <div class="seg" id="tabSize">${SIZES.map(([v, n]) => `<button type="button" data-size="${v}" class="${v === p.size ? 'on' : ''}" aria-pressed="${v === p.size}">${n}</button>`).join('')}</div>
    <label class="lbl" for="tabOpacity">Opacity <b id="tabOpacityV">${p.opacity}%</b></label>
    <input type="range" id="tabOpacity" min="30" max="100" step="5" value="${p.opacity}">
    <p class="muted">The colours follow your color theme.</p>
  </div>`;
function wireLook() {
  const set = x => phone.setTripLook(JSON.stringify(x)), range = $('#tabOpacity');
  document.querySelectorAll('#tabSize button').forEach(b => b.onclick = () => { set({ size: +b.dataset.size }); card(); });
  range.oninput = () => { $('#tabOpacityV').textContent = range.value + '%'; $('#tabMini').style.opacity = range.value / 100; };
  range.onchange = () => set({ opacity: +range.value });
}
function card() {
  const sect = $('#fold-trip'); if (!sect) return;
  sect.hidden = !phone?.tripTab;
  if (sect.hidden) return;
  const p = JSON.parse(phone.tripTab()), brk = FF.onBreak();
  const rest = !p.on && (byShift() || (!FF.S.online && p.place && p.over && !localStorage.getItem(NEVER))); if (rest) p.on = true;
  $('#sv-trip').textContent = rest ? (brk ? 'Hidden on your break' : 'Starts with your shift') : !p.on ? 'Off' : p.place && p.over ? 'On' : 'Needs a permission';
  const need = (text, label, id) => `<p class="tripNeed">${text}</p><button type="button" id="${id}">${label}</button>`;
  $('#tripCard').innerHTML = `<p class="muted">Start and End buttons that stay on screen over your ride apps while you are online. They go away on a break and when your shift ends. FareFlow reads your location only when you tap them.</p>
    <ul class="toggleList"><li><span>Show during my shift</span><button type="button" class="switch ${p.on ? 'on' : ''}" role="switch" aria-checked="${p.on}" aria-label="Show the trip buttons during my shift" id="tripSwitch"><i></i></button></li></ul>`
    + (!p.on ? '' : !p.place ? need('Allow precise location, so a trip can log where it started and ended.', 'Allow location', 'tripAllow')
      : !p.over ? need(`The buttons can’t float over other apps yet.${p.note ? ' Until then, use Start and End in the FareFlow notification.' : ''}`, 'Allow over other apps', 'tripAllow')
        + `<p class="muted">Does Android refuse? Open App info, tap ⋮ at the top right, choose “Allow restricted settings”, then try again.</p><button type="button" id="tripInfo">Open App info</button>`
      : rest ? `<p class="muted">${brk ? 'They come back when your break ends.' : 'They appear when you go online.'}</p>`
      : '<p class="muted">Open another app to see them. Drag the buttons by the line at the top. Tap the line to make them smaller. For two passengers at once, tap Start 2nd.</p>'
        + (p.note ? '' : need('Notifications are off, so there is no backup when a ride app hides the buttons.', 'Allow notifications', 'tripInfo')))
    + (p.on && p.size ? lookCard(p) : '');
  if ($('#tabSize')) wireLook();
  $('#tripSwitch').onclick = () => {
    localStorage.removeItem(HIDDEN);
    if (p.on) localStorage.setItem(NEVER, '1'); else localStorage.removeItem(NEVER);
    phone.setTripTab(!p.on); setTimeout(() => { shiftTab(); card(); }, 150);
  };
  if ($('#tripAllow')) $('#tripAllow').onclick = () => phone.setTripTab(true);
  if ($('#tripInfo')) $('#tripInfo').onclick = () => phone.appInfo();
}

window.FFTrips = { fromPhone, learn, forget, signOut, card, look, shiftTab };
sendPlaces();
look();
card();
if (!window.FFCloud || FF.S.owner) fromPhone(); // with accounts, a new phone waits for the sign-in
FF.refresh();
})();
