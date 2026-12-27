/* FareFlow accounts: driver registration, sign-in, cloud sync and the admin driver list.
   Uses Supabase (see SETUP.md). If config.js has no Supabase keys, the app stays phone-only. */
(() => {
'use strict';

const FF = window.FF;
const CFG = window.FAREFLOW_CONFIG || {};
if (!FF || !CFG.supabaseUrl || !CFG.supabaseKey || !window.supabase) return;

const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'fareflow.auth' },
});
const EMAIL_DOMAIN = 'fareflow.internal'; // logins are mobile numbers; this domain never receives mail
const BUCKET = 'vehicle-photos';
const PROFILE_KEY = 'fareflow.profile';
const SET_KEYS = ['apps', 'cats', 'routes', 'weekStart', 'theme', 'goals', 'online', 'seen', 'billing', 'spots'];
const PAGE = 1000;

const $ = s => document.querySelector(s);
const esc = FF.esc;
const toast = FF.toast;

let user = null;          // signed-in auth user
let profile = null;       // their row in profiles
let snap = null;          // what this phone last synced: { pulledAt, settings, settingsAt, recs: { id: [kind, hash] } }
let status = 'idle';      // idle | syncing | ok | offline | error
let lastSync = 0;

// ---------- helpers ----------
// JSON with sorted keys, so the same object always hashes the same way (jsonb reorders keys).
const stable = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x)
  ? Object.keys(x).sort().reduce((o, key) => (o[key] = x[key], o), {}) : x);
function normMobile(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 7) d = '960' + d; // Maldives numbers are 7 digits
  return d.length >= 8 && d.length <= 15 ? '+' + d : null;
}
const emailOf = mobile => mobile.slice(1) + '@' + EMAIL_DOMAIN;
const showMobile = m => m?.startsWith('+960') ? '+960 ' + m.slice(4, 7) + ' ' + m.slice(7) : (m || '');
const ago = t => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(t).toLocaleDateString(); };
const dateOnly = t => t ? new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '–';
const CAR = '<svg viewBox="0 0 24 24"><path d="M5 17h14M3 13l2-5.5A2 2 0 0 1 6.9 6h10.2a2 2 0 0 1 1.9 1.5L21 13v4a1 1 0 0 1-1 1h-1.5a1 1 0 0 1-1-1v-1h-11v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><circle cx="7.5" cy="13.5" r="1"/><circle cx="16.5" cy="13.5" r="1"/></svg>';

function friendly(err) {
  const m = (err && (err.message || err.error_description || String(err))) || 'Something went wrong';
  if (/fetch|network|load failed/i.test(m)) return 'No internet connection. Try again when you are online.';
  if (/already registered|already exists|user_already_exists/i.test(m)) return 'This mobile number is already registered. Sign in instead.';
  if (/invalid login credentials/i.test(m)) return 'Wrong mobile number or password.';
  if (/email not confirmed/i.test(m)) return 'This account is waiting for confirmation. Ask the FareFlow admin to turn off "Confirm email" in Supabase.';
  if (/database error saving new user/i.test(m)) return 'Could not save your details. Check them and try again.';
  if (/rate limit|too many/i.test(m)) return 'Too many attempts. Wait a few minutes and try again.';
  return m;
}

// Resize a camera photo to a sensible upload size (about 100-300 KB).
function shrink(file, max = 1280) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? resolve(b) : reject(new Error('Could not read that photo')), 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that photo')); };
    img.src = url;
  });
}
async function uploadPhoto(blob) {
  const path = `${user.id}/vehicle-${Date.now()}.jpg`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '3600' });
  if (error) throw error;
  const old = profile?.vehicle_photo;
  const { data, error: e2 } = await sb.from('profiles').update({ vehicle_photo: path }).eq('id', user.id).select().single();
  if (e2) throw e2;
  setProfile(data);
  if (old && old !== path) sb.storage.from(BUCKET).remove([old]).catch(() => {});
}
const photoUrls = {};
async function photoUrl(path) {
  if (!path) return null;
  const hit = photoUrls[path];
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (data?.signedUrl) photoUrls[path] = { url: data.signedUrl, exp: Date.now() + 3500e3 };
  return data?.signedUrl || null;
}

// ---------- sign-in / register screen ----------
const gate = document.createElement('div');
gate.id = 'gate'; gate.hidden = true;
gate.innerHTML = `
  <div class="gateHero">
    <img src="icon.svg" alt="">
    <h1>FareFlow</h1>
    <p>Track every fare. Know your real profit.</p>
  </div>
  <div class="gateCard">
    <div class="seg big" id="gateSeg">
      <button type="button" data-m="login" class="on">Sign in</button>
      <button type="button" data-m="register">Register</button>
    </div>
    <p class="gateNote" id="gateNote" hidden></p>

    <form id="loginForm" autocomplete="on">
      <label>Mobile number<input name="mobile" type="tel" inputmode="tel" autocomplete="username" placeholder="7xx xxxx" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <p class="formErr" hidden></p>
      <button class="primary" type="submit">Sign in</button>
      <button class="link center" type="button" id="forgotBtn">Forgot password?</button>
    </form>

    <form id="registerForm" autocomplete="on" hidden>
      <label>Full name<input name="full_name" type="text" autocomplete="name" maxlength="80" required></label>
      <label>Mobile number<input name="mobile" type="tel" inputmode="tel" autocomplete="tel" placeholder="7xx xxxx" required></label>
      <label>Password <small>(at least 6 characters)</small><input name="password" type="password" autocomplete="new-password" minlength="6" required></label>
      <div class="formSect">Vehicle details</div>
      <label>Vehicle number<input name="vehicle_number" type="text" maxlength="20" placeholder="e.g. P-1234" autocapitalize="characters" required></label>
      <label>Make and model<input name="vehicle_model" type="text" maxlength="60" placeholder="e.g. Toyota Axio"></label>
      <label>Colour<input name="vehicle_color" type="text" maxlength="30" placeholder="e.g. White"></label>
      <label class="photoPick">
        <span class="ph" id="regPhotoPrev">${CAR}<em>Add vehicle photo (optional)</em></span>
        <input name="photo" type="file" accept="image/*" hidden>
      </label>
      <p class="formErr" hidden></p>
      <button class="primary" type="submit">Create account</button>
    </form>
  </div>`;
document.body.appendChild(gate);

function gateMode(m) {
  gate.querySelectorAll('#gateSeg button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
  $('#loginForm').hidden = m !== 'login';
  $('#registerForm').hidden = m !== 'register';
}
gate.querySelectorAll('#gateSeg button').forEach(b => b.onclick = () => gateMode(b.dataset.m));
function showGate() {
  const S = FF.S, n = S.entries.length;
  const note = $('#gateNote');
  note.hidden = !(n && !S.owner);
  note.textContent = `This phone has ${n} saved entr${n === 1 ? 'y' : 'ies'}. They will be added to the account you register or sign in with.`;
  gate.hidden = false; document.documentElement.classList.add('gated');
}
function hideGate() { gate.hidden = true; document.documentElement.classList.remove('gated'); }
function formErr(form, msg) { const p = form.querySelector('.formErr'); p.textContent = msg || ''; p.hidden = !msg; }
function busy(form, on, label) {
  const b = form.querySelector('button[type=submit]');
  b.disabled = on; if (on) { b.dataset.t = b.textContent; b.textContent = label; } else if (b.dataset.t) b.textContent = b.dataset.t;
}

$('#forgotBtn').onclick = () => formErr($('#loginForm'), 'Ask the FareFlow admin to reset your password. They can do it from the Drivers list in the app.');

$('#loginForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = ev.target, mobile = normMobile(f.mobile.value);
  if (!mobile) return formErr(f, 'Enter a valid mobile number.');
  formErr(f); busy(f, true, 'Signing in…');
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email: emailOf(mobile), password: f.password.value });
    if (error) throw error;
    f.reset(); await adopt(data.user);
  } catch (e) { formErr(f, friendly(e)); }
  finally { busy(f, false); }
};

let regPhoto = null;
gate.querySelector('#registerForm input[name=photo]').onchange = async ev => {
  const file = ev.target.files[0]; if (!file) return;
  try {
    regPhoto = await shrink(file);
    $('#regPhotoPrev').innerHTML = `<img src="${URL.createObjectURL(regPhoto)}" alt="Vehicle photo"><em>Change photo</em>`;
  } catch (e) { toast(e.message); }
};
$('#registerForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = ev.target, mobile = normMobile(f.mobile.value);
  const name = f.full_name.value.trim(), plate = f.vehicle_number.value.trim().toUpperCase();
  if (name.length < 2) return formErr(f, 'Enter your full name.');
  if (!mobile) return formErr(f, 'Enter a valid mobile number, for example 7771234.');
  if (f.password.value.length < 6) return formErr(f, 'Use a password of at least 6 characters.');
  if (plate.length < 2) return formErr(f, 'Enter your vehicle number.');
  formErr(f); busy(f, true, 'Creating account…');
  try {
    const { data, error } = await sb.auth.signUp({
      email: emailOf(mobile), password: f.password.value,
      options: { data: { full_name: name, mobile, vehicle_number: plate, vehicle_model: f.vehicle_model.value.trim(), vehicle_color: f.vehicle_color.value.trim() } },
    });
    if (error) throw error;
    if (data.user?.identities && !data.user.identities.length) throw new Error('User already registered');
    if (!data.session) throw new Error('Email not confirmed');
    await adopt(data.user);
    if (regPhoto) {
      try { await uploadPhoto(regPhoto); } catch { toast('Vehicle photo did not upload. Add it in Settings.'); }
    }
    regPhoto = null; f.reset(); $('#regPhotoPrev').innerHTML = `${CAR}<em>Add vehicle photo (optional)</em>`;
    toast('Welcome to FareFlow, ' + name.split(' ')[0]);
  } catch (e) { formErr(f, friendly(e)); }
  finally { busy(f, false); }
};

// ---------- session ----------
function setProfile(p) {
  profile = p;
  if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); else localStorage.removeItem(PROFILE_KEY);
  renderAccount(); renderAdmin();
}
const snapKey = () => 'fareflow.sync.' + user.id;
function loadSnap() {
  try { snap = JSON.parse(localStorage.getItem(snapKey())) || null; } catch { snap = null; }
  if (!snap || typeof snap.recs !== 'object') snap = { pulledAt: null, settings: null, settingsAt: null, recs: {} };
}
const saveSnap = () => user && snap && localStorage.setItem(snapKey(), JSON.stringify(snap));

// Make the signed-in driver the owner of this phone's data.
async function adopt(u) {
  user = u;
  const S = FF.S;
  if (S.owner && S.owner !== u.id) {
    // Left over from another account: keep a copy, then start clean for this driver.
    try { localStorage.setItem('fareflow.v1.prev-' + S.owner, JSON.stringify(S)); } catch {}
    FF.setState({ theme: S.theme });
  }
  FF.S.owner = u.id; FF.persist();
  loadSnap();
  try { setProfile(JSON.parse(localStorage.getItem(PROFILE_KEY))); } catch {}
  if (profile && profile.id !== u.id) setProfile(null);
  hideGate();
  renderAccount();
  window.FFTrips?.fromPhone();
  await sync();
  FF.remindOnline?.();
  loadProfile();
}
async function loadProfile() {
  const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (error || !data) return;
  setProfile(data);
  sb.from('profiles').update({ last_seen_at: new Date().toISOString() }).eq('id', user.id).then(() => {}, () => {});
}

async function signOut() {
  const pending = await sync().then(pendingCount, pendingCount);
  const msg = pending
    ? `${pending} change${pending > 1 ? 's have' : ' has'} not uploaded yet (no internet). Signing out now will remove ${pending > 1 ? 'them' : 'it'} from this phone. Sign out anyway?`
    : 'Sign out? Your data stays safe in your account and is removed from this phone.';
  if (!confirm(msg)) return;
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  finishSignOut();
}
function finishSignOut() {
  window.FFTrips?.signOut();
  if (user) localStorage.removeItem(snapKey());
  user = null; snap = null; setProfile(null);
  FF.setState({ theme: FF.S.theme });
  FF.show('home'); gateMode('login'); showGate();
}

// ---------- sync ----------
const settingsOf = S => Object.fromEntries(SET_KEYS.map(k => [k, S[k] ?? null]));
function localRecords() {
  const m = new Map();
  FF.S.entries.forEach(e => m.set(e.id, ['entry', e]));
  FF.S.shifts.forEach(s => m.set(s.id, ['shift', s]));
  return m;
}
function pendingCount() {
  if (!snap) return 0;
  const local = localRecords(); let n = 0;
  local.forEach(([, o], id) => { if (snap.recs[id]?.[1] !== stable(o)) n++; });
  Object.keys(snap.recs).forEach(id => { if (!local.has(id)) n++; });
  if (stable(settingsOf(FF.S)) !== snap.settings) n++;
  return n;
}

async function pull(first) {
  const S = FF.S; let changed = false;
  // Records changed since the last pull (with a minute of overlap, re-applying is harmless).
  const since = snap.pulledAt ? new Date(Date.parse(snap.pulledAt) - 60e3).toISOString() : null;
  let maxAt = snap.pulledAt;
  for (let from = 0; ; from += PAGE) {
    let q = sb.from('records').select('id,kind,data,deleted,updated_at').order('updated_at').order('id').range(from, from + PAGE - 1);
    if (since) q = q.gt('updated_at', since);
    const { data, error } = await q;
    if (error) throw error;
    for (const r of data) {
      if (!maxAt || r.updated_at > maxAt) maxAt = r.updated_at;
      const list = r.kind === 'shift' ? S.shifts : S.entries;
      const i = list.findIndex(x => x.id === r.id), known = snap.recs[r.id];
      // Skip items edited on this phone since the last sync; the push that follows sends them up.
      const dirty = !first && (i >= 0 ? known?.[1] !== stable(list[i]) : !!known);
      if (dirty) continue;
      if (r.deleted) {
        if (i >= 0) { list.splice(i, 1); changed = true; }
        delete snap.recs[r.id];
      } else {
        const h = stable(r.data);
        if (i < 0) { list.push(r.data); changed = true; }
        else if (stable(list[i]) !== h) { list[i] = r.data; changed = true; }
        snap.recs[r.id] = [r.kind, h];
      }
    }
    if (data.length < PAGE) break;
  }
  snap.pulledAt = maxAt;

  const { data: st, error } = await sb.from('user_settings').select('data,updated_at').maybeSingle();
  if (error) throw error;
  if (st && st.updated_at !== snap.settingsAt) {
    const localH = stable(settingsOf(S));
    if (first || localH === snap.settings) {
      SET_KEYS.forEach(k => { if (k in st.data) S[k] = st.data[k]; });
      snap.settings = stable(settingsOf(S)); snap.settingsAt = st.updated_at;
      if (localH !== snap.settings) changed = true;
    }
  }
  return changed;
}

async function push() {
  const local = localRecords(), rows = [];
  local.forEach(([kind, o], id) => {
    const h = stable(o);
    if (snap.recs[id]?.[1] !== h) rows.push({ row: { user_id: user.id, id, kind, data: o, deleted: false }, h });
  });
  Object.keys(snap.recs).forEach(id => {
    if (!local.has(id)) rows.push({ row: { user_id: user.id, id, kind: snap.recs[id][0], data: {}, deleted: true }, h: null });
  });
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500);
    const { error } = await sb.from('records').upsert(part.map(x => x.row), { onConflict: 'user_id,id' });
    if (error) throw error;
    part.forEach(({ row, h }) => { if (row.deleted) delete snap.recs[row.id]; else snap.recs[row.id] = [row.kind, h]; });
    saveSnap();
  }
  const set = settingsOf(FF.S), sh = stable(set);
  if (sh !== snap.settings) {
    const { data, error } = await sb.from('user_settings').upsert({ user_id: user.id, data: set }, { onConflict: 'user_id' }).select('updated_at').single();
    if (error) throw error;
    snap.settings = sh; snap.settingsAt = data.updated_at;
  }
}

// Trips from the Start and End buttons. They have their own table, so a database without it only means they stay on this phone.
async function syncTrips() {
  const S = FF.S; let changed = false, maxAt = snap.tripsAt;
  snap.trips = snap.trips || {};
  for (let from = 0; ; from += PAGE) {
    let q = sb.from('trips').select('id,data,deleted,updated_at').order('updated_at').order('id').range(from, from + PAGE - 1);
    if (snap.tripsAt) q = q.gt('updated_at', new Date(Date.parse(snap.tripsAt) - 60e3).toISOString());
    const { data, error } = await q;
    if (error) throw error;
    for (const r of data) {
      if (!maxAt || r.updated_at > maxAt) maxAt = r.updated_at;
      const i = S.trips.findIndex(t => t.id === r.id), known = snap.trips[r.id];
      if (i >= 0 ? known !== stable(S.trips[i]) : known) continue; // changed on this phone: sent up below
      if (r.deleted) { if (i >= 0) { S.trips.splice(i, 1); changed = true; } delete snap.trips[r.id]; continue; }
      const h = stable(r.data);
      if (i < 0) { S.trips.push(r.data); changed = true; } else if (h !== known) { S.trips[i] = r.data; changed = true; }
      snap.trips[r.id] = h;
    }
    if (data.length < PAGE) break;
  }
  snap.tripsAt = maxAt;
  const now = new Map(S.trips.map(t => [t.id, stable(t)]));
  const rows = [...S.trips.filter(t => snap.trips[t.id] !== now.get(t.id)).map(t => ({ user_id: user.id, id: t.id, data: t, deleted: false })),
    ...Object.keys(snap.trips).filter(id => !now.has(id)).map(id => ({ user_id: user.id, id, data: {}, deleted: true }))];
  if (rows.length) {
    const { error } = await sb.from('trips').upsert(rows, { onConflict: 'user_id,id' });
    if (error) throw error;
    rows.forEach(r => { if (r.deleted) delete snap.trips[r.id]; else snap.trips[r.id] = now.get(r.id); });
  }
  return changed;
}

let timer = null, running = null, queued = null;
function sync() {
  if (!user) return Promise.resolve();
  // One sync at a time; a request made during a sync runs once more right after it.
  if (running) return queued || (queued = running.then(() => { queued = null; return sync(); }));
  clearTimeout(timer);
  running = (async () => {
    setStatus('syncing');
    try {
      const first = !snap.pulledAt && !snap.settingsAt && !Object.keys(snap.recs).length;
      const changed = await pull(first);
      await push();
      const trips = await syncTrips().catch(e => { console.info('FareFlow trips stay on this phone:', e.message); return false; });
      saveSnap();
      if (changed || trips) { FF.persist(); FF.applyTheme(); FF.refresh(); }
      lastSync = Date.now(); setStatus('ok');
    } catch (e) {
      saveSnap();
      setStatus(navigator.onLine === false || /fetch|network|load failed/i.test(e?.message || '') ? 'offline' : 'error', e);
      if (/jwt|token|not authenticated/i.test(e?.message || '')) sb.auth.refreshSession().catch(() => {});
    }
  })().finally(() => { running = null; });
  return running;
}
window.FFCloud = {
  changed() {
    if (!user) return;
    clearTimeout(timer); timer = setTimeout(sync, 1200);
    renderSyncLine();
  },
  sync,
};
window.addEventListener('online', () => sync());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 120e3);

// ---------- account card (Settings) ----------
function setStatus(s, err) { status = s; if (err) console.warn('FareFlow sync:', err); renderSyncLine(); }
function renderSyncLine() {
  const el = $('#syncLine'); if (!el) return;
  const n = pendingCount();
  const t = {
    syncing: ['busy', 'Syncing…'],
    ok: n ? ['busy', 'Saving changes…'] : ['ok', 'All changes saved to your account · ' + ago(lastSync)],
    offline: ['warn', `Offline · ${n || 'no'} change${n === 1 ? '' : 's'} waiting to upload`],
    error: ['warn', `Could not sync just now · ${n} change${n === 1 ? '' : 's'} waiting`],
    idle: ['busy', 'Connecting…'],
  }[status];
  el.className = 'syncLine ' + t[0]; el.textContent = t[1];
}
async function renderAccount() {
  const sect = $('#accountSect'); if (!sect) return;
  sect.hidden = !user;
  if (!user) return;
  const p = profile;
  const card = $('#accountCard');
  card.innerHTML = `
    <div class="acct">
      <button class="acctPhoto" id="acctPhoto" aria-label="Change vehicle photo">${CAR}</button>
      <div class="mid">
        <b>${esc(p?.full_name || 'Your account')}</b>
        <small>${esc(showMobile(p?.mobile))}</small>
        <small>${esc([p?.vehicle_number, p?.vehicle_model, p?.vehicle_color].filter(Boolean).join(' · '))}</small>
      </div>
    </div>
    <p class="syncLine" id="syncLine"></p>
    <div class="acctBtns">
      <button id="editProfile">Edit details</button>
      <label class="fileBtn" id="photoBtnWrap">${p?.vehicle_photo ? 'Change' : 'Add'} vehicle photo<input type="file" id="photoInput" accept="image/*" hidden></label>
      <button id="syncNow">Sync now</button>
      <button id="signOut" class="danger">Sign out</button>
    </div>`;
  renderSyncLine();
  $('#acctPhoto').onclick = () => $('#photoInput').click();
  $('#photoInput').onchange = async ev => {
    const file = ev.target.files[0]; if (!file) return;
    toast('Uploading photo…');
    try { await uploadPhoto(await shrink(file)); toast('Vehicle photo saved'); }
    catch (e) { toast(friendly(e)); }
  };
  $('#editProfile').onclick = openProfileSheet;
  $('#syncNow').onclick = () => sync().then(() => toast(status === 'ok' ? 'Synced' : 'Could not sync. Check your internet.'));
  $('#signOut').onclick = signOut;
  if (p?.vehicle_photo) {
    const url = await photoUrl(p.vehicle_photo).catch(() => null);
    if (url && $('#acctPhoto')) $('#acctPhoto').innerHTML = `<img src="${esc(url)}" alt="Vehicle photo">`;
  }
}

// ---------- bottom sheet (edit details, admin password reset) ----------
const sheet = document.createElement('div');
sheet.id = 'sheet'; sheet.hidden = true;
sheet.innerHTML = '<div class="sheetBg"></div><form class="sheetBody" autocomplete="off"></form>';
document.body.appendChild(sheet);
sheet.querySelector('.sheetBg').onclick = () => { sheet.hidden = true; };
function openSheet(html, onSubmit) {
  const f = sheet.querySelector('form');
  f.innerHTML = html + '<p class="formErr" hidden></p><button class="primary" type="submit">Save</button><button class="ghost" type="button" data-close>Cancel</button>';
  f.querySelector('[data-close]').onclick = () => { sheet.hidden = true; };
  f.onsubmit = async ev => {
    ev.preventDefault(); formErr(f); busy(f, true, 'Saving…');
    try { await onSubmit(f); sheet.hidden = true; } catch (e) { formErr(f, friendly(e)); } finally { busy(f, false); }
  };
  sheet.hidden = false;
  f.querySelector('input')?.focus();
}
function openProfileSheet() {
  const p = profile || {};
  openSheet(`<h2>Edit details</h2>
    <label>Full name<input name="full_name" type="text" maxlength="80" value="${esc(p.full_name)}" required></label>
    <label>Mobile number<input type="text" value="${esc(showMobile(p.mobile))}" disabled></label>
    <label>Vehicle number<input name="vehicle_number" type="text" maxlength="20" value="${esc(p.vehicle_number)}" required></label>
    <label>Make and model<input name="vehicle_model" type="text" maxlength="60" value="${esc(p.vehicle_model)}"></label>
    <label>Colour<input name="vehicle_color" type="text" maxlength="30" value="${esc(p.vehicle_color)}"></label>
    <label>New password <small>(leave blank to keep it)</small><input name="password" type="password" autocomplete="new-password" minlength="6"></label>
    <p class="muted">To change your mobile number, ask the FareFlow admin.</p>`, async f => {
    const name = f.full_name.value.trim(), plate = f.vehicle_number.value.trim().toUpperCase();
    if (name.length < 2) throw new Error('Enter your full name.');
    if (plate.length < 2) throw new Error('Enter your vehicle number.');
    const { data, error } = await sb.from('profiles').update({
      full_name: name, vehicle_number: plate,
      vehicle_model: f.vehicle_model.value.trim() || null, vehicle_color: f.vehicle_color.value.trim() || null,
    }).eq('id', user.id).select().single();
    if (error) throw error;
    if (f.password.value) {
      const { error: e2 } = await sb.auth.updateUser({ password: f.password.value });
      if (e2) throw e2;
    }
    setProfile(data); toast('Details saved');
  });
}

// ---------- admin: driver list ----------
let drivers = [], driverQuery = '';
async function renderAdmin() {
  const sect = $('#adminSect'); if (!sect) return;
  sect.hidden = !profile?.is_admin;
  if (!profile?.is_admin) return;
  $('#drivers').innerHTML = `
    <div class="addRow"><input id="driverSearch" type="text" placeholder="Search name, mobile or vehicle" value="${esc(driverQuery)}"><button id="driverCsv" type="button">CSV</button></div>
    <p class="muted" id="driverCount">Loading drivers…</p>
    <div class="driverList" id="driverList"></div>`;
  $('#driverSearch').oninput = ev => { driverQuery = ev.target.value; drawDrivers(); };
  $('#driverCsv').onclick = exportDrivers;
  const { data, error } = await sb.from('profiles').select('*').order('created_at', { ascending: false }).limit(5000);
  if (error) { $('#driverCount').textContent = friendly(error); return; }
  drivers = data; drawDrivers();
}
async function drawDrivers() {
  const q = driverQuery.trim().toLowerCase();
  const list = drivers.filter(d => !q || [d.full_name, d.mobile, d.vehicle_number, d.vehicle_model].some(v => String(v || '').toLowerCase().includes(q)));
  const weekAgo = Date.now() - 7 * 864e5;
  const svd = $('#sv-drivers'); if (svd) svd.textContent = drivers.length;
  $('#driverCount').textContent = `${drivers.length} registered · ${drivers.filter(d => d.last_seen_at && Date.parse(d.last_seen_at) > weekAgo).length} active this week` + (q ? ` · ${list.length} shown` : '');
  $('#driverList').innerHTML = list.map(d => `
    <div class="driver">
      <span class="dPhoto" data-photo="${esc(d.vehicle_photo || '')}">${CAR}</span>
      <div class="mid">
        <b>${esc(d.full_name)}${d.is_admin ? ' <em>admin</em>' : ''}</b>
        <small><a href="tel:${esc(d.mobile)}">${esc(showMobile(d.mobile))}</a></small>
        <small>${esc([d.vehicle_number, d.vehicle_model, d.vehicle_color].filter(Boolean).join(' · '))}</small>
        <small>Joined ${dateOnly(d.created_at)} · last active ${d.last_seen_at ? ago(Date.parse(d.last_seen_at)) : 'never'}</small>
      </div>
      <button class="link" data-reset="${esc(d.id)}">Reset password</button>
    </div>`).join('') || '<div class="emptyMini">No drivers found.</div>';
  $('#driverList').querySelectorAll('[data-reset]').forEach(b => b.onclick = () => resetPassword(drivers.find(d => d.id === b.dataset.reset)));
  const paths = list.map(d => d.vehicle_photo).filter(Boolean);
  if (paths.length) {
    const { data } = await sb.storage.from(BUCKET).createSignedUrls(paths.slice(0, 200), 3600);
    (data || []).forEach(r => {
      if (!r.signedUrl) return;
      document.querySelectorAll(`.dPhoto[data-photo="${CSS.escape(r.path)}"]`).forEach(el => {
        el.innerHTML = `<a href="${esc(r.signedUrl)}" target="_blank" rel="noopener"><img src="${esc(r.signedUrl)}" alt="Vehicle photo" loading="lazy"></a>`;
      });
    });
  }
}
function resetPassword(d) {
  if (!d) return;
  openSheet(`<h2>Reset password</h2>
    <p class="muted">Set a new password for <b>${esc(d.full_name)}</b> (${esc(showMobile(d.mobile))}) and tell them what it is. They can change it later in Settings.</p>
    <label>New password<input name="password" type="text" minlength="6" required></label>`, async f => {
    const { error } = await sb.rpc('admin_set_password', { target: d.id, new_password: f.password.value });
    if (error) throw error;
    toast('Password changed for ' + d.full_name.split(' ')[0]);
  });
}
function exportDrivers() {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Name', 'Mobile', 'Vehicle number', 'Make and model', 'Colour', 'Has photo', 'Joined', 'Last active', 'Admin']];
  drivers.forEach(d => rows.push([d.full_name, d.mobile, d.vehicle_number, d.vehicle_model, d.vehicle_color, d.vehicle_photo ? 'yes' : 'no', d.created_at?.slice(0, 10), d.last_seen_at?.slice(0, 10), d.is_admin ? 'yes' : '']));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = `fareflow-drivers-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

// ---------- start ----------
const backupNote = $('#backupNote');
if (backupNote) backupNote.textContent = 'Your data is saved to your account and kept on this phone, so it works offline. A backup file is still handy for your own records.';
// Show the sign-in screen at once if this phone has never signed in (no flash of the app).
if (!localStorage.getItem('fareflow.auth')) showGate();
sb.auth.getSession().then(({ data }) => {
  if (data.session?.user) adopt(data.session.user); else showGate();
});
sb.auth.onAuthStateChange((ev, session) => {
  if (ev === 'SIGNED_OUT' && user) finishSignOut();
  if (ev === 'TOKEN_REFRESHED' && session?.user) user = session.user;
});
})();
