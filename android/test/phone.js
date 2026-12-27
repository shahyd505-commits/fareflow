// Shared by the tests: talks to the phone with adb, and to the app's page with the web view's debugging port.
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path');
const APP = 'mv.fareflow.app', out = process.argv[3];
const SLOW = +process.env.SLOW || 1; // raise for an emulator without hardware acceleration
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1e8 }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms * SLOW));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const shot = async n => { await sleep(5000); fs.writeFileSync(path.join(out, n + '.png'), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8 })); }; // emulators draw late
const front = () => /ResumedActivity.*mv\.fareflow\.app/.test(adb('shell', 'dumpsys activity activities'));
const back = async () => { adb('shell', 'input keyevent 4'); await sleep(1200); };
async function until(f, m, tries = 60) { for (let i = 0; i < tries; i++) { try { if (await f()) return ok(true, m); } catch (e) { /* not yet */ } await sleep(1000); } ok(false, m); }

let ws, onEvent, n = 0; const waiting = {};
async function connect(before) {
  const pid = adb('shell', 'pidof ' + APP);
  adb('forward', 'tcp:9333', 'localabstract:webview_devtools_remote_' + pid);
  const page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find(x => x.url.includes('/fareflow/'));
  ws = new WebSocket(page.webSocketDebuggerUrl);
  ws.onmessage = e => { const d = JSON.parse(e.data); d.id ? waiting[d.id]?.(d) : onEvent?.(d); };
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  if (before) await before();
  return true;
}
const send = (method, params = {}) => new Promise(r => { waiting[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); });
const js = expression => new Promise(r => { waiting[++n] = d => r(d.result?.result?.value); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } })); });
const visible = s => js(`!!document.querySelector('${s}')?.getClientRects().length`);
const launch = () => adb('shell', `am start -W -n ${APP}/.MainActivity`);
const finish = () => {
  const crash = adb('logcat', '-d', '-b', 'crash'); ok(!crash.includes(APP), 'no crashes'); if (crash.includes(APP)) console.log(crash.slice(0, 3000));
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
};
module.exports = { APP, adb, sleep, ok, shot, front, back, until, connect, send, js, visible, launch, finish, listen: f => { onEvent = f; } };
