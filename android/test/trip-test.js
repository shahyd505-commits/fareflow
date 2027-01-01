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
  go(4.1755, 73.5093);
  launch(); await until(() => connect(localPage), 'app opens');
  await until(() => js('typeof FFTrips === "object" && typeof FFAndroid === "object"'), 'this version of the page is running');
  await js('document.querySelector("#gate").hidden = true; document.documentElement.classList.remove("gated"); FF.show("settings"); document.querySelector("#fold-trip").open = true');
  await js('document.querySelector("#tripSwitch").click()'); await sleep(4000); await shot('t0-allow');
  ok(!front(), "Android's own page asks to float over other apps");
  ok(adb('shell', 'dumpsys notification --noredact').includes('Ready for the next trip'), 'the notification buttons work without it');
  adb('shell', `appops set ${APP} SYSTEM_ALERT_WINDOW allow`); launch(); await sleep(2000);
  ok(await js('document.querySelector("#sv-trip").textContent') === 'Starts with your shift', 'before the shift the buttons wait');
  adb('shell', 'am start -a android.intent.action.DIAL'); await sleep(3000); ok(!floating().tab && !adb('shell', 'dumpsys notification --noredact').includes('Ready for the next trip'), 'and do not float');
  launch(); await sleep(1500); await js('if (!FF.S.online) document.querySelector("#shiftBtn").click()'); await sleep(1500);
  ok(front(), 'going online asks nothing'); ok(await js('document.querySelector("#sv-trip").textContent') === 'On', 'Settings says the buttons are on'); ok(!floating().tab, 'and they stay out of the way inside FareFlow'); await shot('t1-settings');

  adb('shell', 'am start -a android.intent.action.DIAL'); await sleep(4000); // not Settings: it hides floating windows, as Android lets any app do
  ok(!front() && !!floating().tab, 'buttons float over another app'); await shot('t2-ready');
  tapTab(END); await sleep(800); ok(!(await trips()).length, 'End does nothing before Start');
  tapTab(START); await sleep(1500);
  ok((await trips()).length === 1 && !!floating().note, 'Start logs a trip'); await shot('t3-started');
  await until(async () => { go(4.1755, 73.5093); return (await trips())[0].from?.p === 'Malé'; }, 'and finds the place', 30);
  ok(await js('FF.S.trips.length') === 1, 'the app knows about it at once');
  ok(/On a trip/.test(adb('shell', 'dumpsys notification --noredact')), 'the notification shows the trip');
  await sleep(6000); ok(!floating().note, 'the pop-up goes away'); await shot('t4-running');

  go(4.1888, 73.5274); await sleep(3000); tapTab(END); await sleep(2000); await shot('t5-ended');
  await until(async () => { go(4.1888, 73.5274); return (await js('FF.S.trips[0].to?.p')) === 'T 1'; }, 'End logs the time and place', 12);
  const n = floating().note; ok(!!n, 'pop-up offers to add the fare');
  if (n) { tap(n[0] + (n[2] - n[0]) * 0.83, n[3] - 35 * px); await sleep(3000); }
  ok(front() && await js('document.querySelector("#tripPick .on b")?.textContent') === 'Malé to T 1', 'Add fare opens the form with the trip picked'); await shot('t6-form');
  await js('document.querySelector("#amount").value = "75"; document.querySelector("#saveBtn").click()'); await sleep(500);
  ok(await js('(() => { const e = FF.S.entries[0]; return e.amount === 75 && e.trip.from.p === "Malé" && e.trip.to.p === "T 1" && !FF.S.trips.length; })()'), 'the fare keeps the trip');
  await sleep(33000); ok(await js('FFTrips.fromPhone(), FF.S.trips.length') === 0 && !(await trips()).length, 'and the phone lets go of it');

  // two trips at the same time
  const open = async () => (await trips()).filter(t => !t.e).map(t => t.id);
  adb('shell', 'am start -a android.intent.action.DIAL'); await sleep(3000);
  tapTab(START); await sleep(2500); tapTab(START); await sleep(1500);
  const [one, two] = await open(); ok(!!one && !!two && (await open()).length === 2, 'Start 2nd runs a second trip'); await shot('t6b-two');
  const note = adb('shell', 'dumpsys notification --noredact'); ok(note.includes('On two trips') && note.includes('End 2'), 'the notification shows both');
  tapTab(END); await sleep(2000); ok((await open()).join() === one, 'End 2 ends only the second'); await shot('t6c-one-left');
  const w = floating().note; ok(!!w, 'with Undo'); if (w) tap(w[0] + (w[2] - w[0]) * 0.17, w[3] - 35 * px); await sleep(1500);
  ok((await open()).join() === [one, two].join(), 'Undo sets it running again');
  const [x0, y0, x1] = floating().tab, at = `input tap ${Math.round((x0 + x1) / 2)} ${Math.round(y0 + START * px)}`;
  adb('shell', `${at}; ${at}`); await sleep(2000);
  ok((await open()).join() === two && (await trips()).length === 2, 'End 1 ends only the first, and a double tap does nothing more');
  tapTab(END); await sleep(2000); ok(!(await open()).length && await js('FF.S.trips.filter(t => t.e).length') === 2, 'both end up as separate trips in the app');
  await js('FF.S.trips.forEach(t => FFTrips.forget(t.id)); FF.S.trips = []; FF.save()'); await sleep(16000);

  // the driver's look
  const w0 = floating().tab; launch(); await sleep(1500);
  await js(`FF.show("settings"); document.querySelector('[data-theme-id=coral]').click(); document.querySelector('[data-size="125"]').click()`);
  await js('(() => { const r = document.querySelector("#tabOpacity"); r.value = 60; r.oninput(); r.onchange(); r.scrollIntoView({ block: "end" }); })()'); await sleep(1000); await shot('t6d-look');
  adb('shell', 'am start -a android.intent.action.DIAL'); await sleep(3000); await shot('t6e-coral');
  const w1 = floating().tab; ok(Math.abs((w1[2] - w1[0]) / (w0[2] - w0[0]) - 1.25) < 0.03, 'Large makes the buttons larger');
  const [,, r, b] = w1, raw = require('child_process').execFileSync('adb', ['exec-out', 'screencap'], { maxBuffer: 1e8 });
  const W = raw.readUInt32LE(0), o = raw.length - W * raw.readUInt32LE(4) * 4 + (Math.round(b - 4 * px) * W + Math.round(r - 12 * px)) * 4;
  const [R, G, B] = raw.subarray(o, o + 3); ok(R > G + 30 && R > B + 25 && R > 0x8c + 15, `they wear the Coral colour and let the app behind show through (${R}, ${G}, ${B})`);
  launch(); await sleep(1500); await js(`document.querySelector('[data-theme-id=lagoon]').click(); FareFlowAndroid.setTripLook('{"size":100,"opacity":100}')`); await sleep(1000);

  // drag to the other side, then undo
  adb('shell', 'input keyevent 3'); await sleep(1500);
  const [l, t] = floating().tab; adb('shell', `input swipe ${l + 46 * px} ${t + 15 * px} ${20 * px} ${t + 200 * px} 2000`); await sleep(1000); // slow: adb's last step before letting go can be 100 ms short of the end
  const m = floating().tab; ok(m[0] < 20 && Math.abs(m[1] - t - 185 * px) < 25 * px, 'dragging moves the buttons to the other side'); await shot('t7-moved');
  tapTab(START); await sleep(1500); const u = floating().note; tap((u[0] + u[2]) / 2, u[3] - 35 * px); await sleep(1500);
  ok(!(await trips()).length && await js('FF.S.trips.length') === 0, 'Undo removes the trip');

  // FareFlow swiped away: the buttons stay, and a hidden page takes the trip to the account
  const task = adb('shell', 'am stack list').match(new RegExp(`taskId=(\\d+): ${APP}`))?.[1]; adb('shell', 'am stack remove ' + task); await sleep(3000);
  ok(!!floating().tab && !!adb('shell', `pidof ${APP} || true`), 'buttons stay when FareFlow is closed');
  tapTab(START); await sleep(9000);
  const pages = await (await fetch('http://127.0.0.1:9333/json')).json().catch(() => []);
  ok(pages.some(p => p.url.startsWith(SITE)), 'the page opens out of sight to save it');
  launch(); await sleep(6000); await connect(localPage).catch(() => 0); // a new page: without this it is the live site's
  await until(() => js('typeof FFTrips?.shiftTab === "function" && typeof FFAndroid === "object"'), 'the reopened page is this version too');
  ok((await trips()).length === 1, 'the trip is still running when FareFlow opens again'); await shot('t8-reopened');
  adb('shell', 'input keyevent 3'); await sleep(1500); ok(!!floating().tab, 'the buttons return when FareFlow is left'); launch(); await sleep(1500);

  // a break hides the buttons, but not before the running trip has ended
  const why = async () => { // what both sides say when the buttons are missing
    if (floating().tab) return;
    console.log('NO BUTTONS', await js(`JSON.stringify({ tab: FareFlowAndroid.tripTab(), trips: FareFlowAndroid.trips(), online: FF.S.online, here: document.visibilityState, kept: Object.entries(localStorage).filter(([k]) => k.startsWith('fareflow.tab')) })`));
    console.log(adb('shell', 'dumpsys activity activities').split('\n').filter(l => l.includes(APP) && /state=|mVisible|ResumedActivity/.test(l)).join('\n'));
    console.log(adb('shell', `dumpsys activity services ${APP}`).split('\n').filter(l => /ServiceRecord|isForeground/.test(l)).join('\n'));
  };
  const dial = async () => { adb('shell', 'am start -a android.intent.action.DIAL'); await sleep(3000); };
  await js('document.querySelector("#gate").hidden = true; document.documentElement.classList.remove("gated"); FFTrips.fromPhone(); if (!FF.S.online) document.querySelector("#shiftBtn").click(); document.querySelector("#shiftBtn").click(); document.querySelector("#breakGo").click()');
  await dial(); await why();
  await until(async () => !!floating().tab && (await trips()).some(x => !x.e), 'on a break the buttons stay while a trip runs', 15);
  tapTab(END); await until(async () => !floating().tab, 'and go away once it has ended'); await shot('t9-break');
  ok(!adb('shell', 'dumpsys notification --noredact').includes('Ready for the next trip'), 'their notification too');
  launch(); await sleep(2000); await dial(); ok(!floating().tab, 'opening FareFlow does not bring them back');
  launch(); await sleep(1500); await js('document.querySelector("#shiftBtn").click(); document.querySelector("#breakEnd").click()'); await sleep(1000);
  ok(front(), 'Resume asks nothing'); await dial(); ok(!!floating().tab, 'Resume brings the buttons back'); await shot('t10-resumed'); launch(); await sleep(1500);

  // the end of the shift hides them, the next one shows them
  await js('document.querySelector("#shiftBtn").click(); document.querySelector("#shiftEnd").click(); document.querySelector("#shiftEndYes").click()'); await sleep(1000);
  await dial(); ok(!floating().tab, 'the end of the shift hides the buttons'); await shot('t11-offline');
  launch(); await sleep(1500); await js('document.querySelector("#shiftBtn").click()'); await sleep(1500); ok(front(), 'the next shift asks nothing');
  await dial(); ok(!!floating().tab, 'and shows them'); launch(); await sleep(1500);

  await js('FareFlowAndroid.setTripTab(false)'); await sleep(1000); adb('shell', 'input keyevent 3'); await sleep(1500);
  ok(!floating().tab && (await trips()).every(x => x.e), 'switching off removes the buttons and ends the trip');
  finish();
})().catch(e => { console.error(e); process.exit(1); });
