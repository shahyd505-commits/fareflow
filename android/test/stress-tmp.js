// Tries the floating Start and End buttons over another app, with a made-up location.
// The page comes from this checkout, not the live site, so both sides of a change are tested together.
// Run: node android/test/trip-test.js <app-debug.apk> <output folder>     (needs an emulator: it sets the location)
const fs = require('fs'), path = require('path');
const { APP, adb, sleep, ok, shot, front, until, connect, send, js, launch, finish, listen } = require('./phone.js');
const apk = process.argv[2], ROOT = path.join(__dirname, '../..'), SITE = 'https://shahyd505-commits.github.io/fareflow/';
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', json: 'application/json', ttf: 'font/ttf' };
const go = (lat, lng) => adb('emu', 'geo', 'fix', String(lng), String(lat));
const px = +adb('shell', 'wm density').match(/(\d+)\s*$/)[1] / 160;
const trips = async () => JSON.parse(await js('FareFlowAndroid.trips()')).trips;

async function localPage() {
  listen(({ method, params }) => {
    if (method !== 'Fetch.requestPaused') return;
    const name = params.request.url.slice(SITE.length).split('?')[0] || 'index.html', file = path.join(ROOT, name);
    if (!fs.existsSync(file)) return send('Fetch.continueRequest', { requestId: params.requestId });
    send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200, body: fs.readFileSync(file).toString('base64'),
      responseHeaders: [{ name: 'content-type', value: TYPES[file.split('.').pop()] || 'text/plain' }] });
  });
  await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true }); await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Fetch.enable', { patterns: [{ urlPattern: SITE + '*' }] });
  await send('Page.reload', { ignoreCache: true });
}
// Our windows over other apps, as [left, top, right, bottom] in pixels: the tab is the narrow one.
function floating() {
  const all = adb('shell', 'dumpsys window windows').split(/\n(?=\s*Window #)/).filter(w => /APPLICATION_OVERLAY/.test(w) && w.includes(APP) && /isVisible=true/.test(w));
  const boxes = all.map(w => w.match(/[ (]frame=\[(-?\d+),(-?\d+)\]\[(\d+),(\d+)\]/)?.slice(1).map(Number)).filter(Boolean);
  return { tab: boxes.find(b => b[2] - b[0] < 120 * px), note: boxes.find(b => b[2] - b[0] >= 120 * px) };
}
const tap = (x, y) => adb('shell', `input tap ${Math.round(x)} ${Math.round(y)}`);
const tapTab = dp => { const [l, t, r] = floating().tab; tap((l + r) / 2, t + dp * px); };
const START = 57, END = 117; // middle of each button, in dp from the top of the tab

(async () => {
  adb('install', '-r', apk); adb('shell', 'pm clear ' + APP); adb('logcat', '-c');
  for (const p of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS']) adb('shell', `pm grant ${APP} android.permission.${p}`);
  adb('shell', `appops set ${APP} SYSTEM_ALERT_WINDOW allow`); go(4.1755, 73.5093);
  const ready = 'typeof FFTrips?.shiftTab === "function" && typeof FFAndroid === "object"', open = 'document.querySelector("#gate").hidden = true; document.documentElement.classList.remove("gated"); FFTrips.fromPhone(); ';
  const why = async () => { // what both sides say when the buttons are missing
    if (floating().tab) return;
    console.log('NO BUTTONS', await js(`JSON.stringify({ tab: FareFlowAndroid.tripTab(), trips: FareFlowAndroid.trips(), online: FF.S.online, here: document.visibilityState, kept: Object.entries(localStorage).filter(([k]) => k.startsWith('fareflow.tab')) })`));
    console.log(adb('shell', 'dumpsys activity activities').split('\n').filter(l => l.includes(APP) && /state=|mVisible|ResumedActivity/.test(l)).join('\n'));
    console.log(adb('shell', `dumpsys activity services ${APP}`).split('\n').filter(l => /ServiceRecord|isForeground/.test(l)).join('\n'));
  };
  launch(); await until(() => connect(localPage), 'app opens'); await until(() => js(ready), 'page');
  await js(open + 'if (!FF.S.online) document.querySelector("#shiftBtn").click()'); await sleep(1500);
  for (let i = 1; i <= 10; i++) {
    adb('shell', 'input keyevent 3'); await sleep(1500);
    const task = adb('shell', 'am stack list').match(new RegExp(`taskId=(\\d+): ${APP}`))?.[1]; adb('shell', 'am stack remove ' + task); await sleep(3000);
    if (!floating().tab) { console.log(i, 'no tab after swiping away'); } else tapTab(START);
    await sleep(9000); launch(); await sleep(6000); await connect(localPage).catch(() => 0); await until(() => js(ready), 'page ' + i); await sleep(3000);
    adb('shell', 'input keyevent 3'); await sleep(1500); launch(); await sleep(1500);
    await js(open + 'if (!FF.S.online) document.querySelector("#shiftBtn").click(); document.querySelector("#shiftBtn").click(); document.querySelector("#breakGo").click()');
    const t0 = Date.now(); adb('shell', 'am start -a android.intent.action.DIAL');
    let ms = null, last = '';
    while (Date.now() - t0 < 20000 && ms === null) { if (floating().tab) ms = Date.now() - t0; else if (Date.now() - t0 > 3000 && !last) { last = 'x'; await why(); } else await sleep(150); }
    console.log('ROUND', i, 'tab after ms', ms, 'running', (await trips()).filter(x => !x.e).length, 'logcat stop', adb('logcat', '-d', '-b', 'events', '-v', 'time').split('\n').filter(l => l.includes(APP) && /wm_(on_stop|stop_activity|on_paused|add_to_stopping)/.test(l)).slice(-4).join(' | '));
    if (floating().tab) tapTab(END); await sleep(1500); launch(); await sleep(1500);
    await js('if (FF.onBreak()) { document.querySelector("#shiftBtn").click(); document.querySelector("#breakEnd").click(); }'); await sleep(1500);
  }
  finish();
})().catch(e => { console.error(e); process.exit(1); });
