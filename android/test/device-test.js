// Installs the debug APK on a running emulator or phone and checks it against the live site.
// Run: node android/test/device-test.js <app-debug.apk> <output folder>     (needs adb and Node 22)
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path');
const [apk, out] = process.argv.slice(2), APP = 'mv.fareflow.app';
const SLOW = +process.env.SLOW || 1; // raise for an emulator without hardware acceleration
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1e8 }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms * SLOW));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const shot = async n => { await sleep(5000); fs.writeFileSync(path.join(out, n + '.png'), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8 })); }; // emulators draw late
const front = () => /ResumedActivity.*mv\.fareflow\.app/.test(adb('shell', 'dumpsys activity activities'));
const back = async () => { adb('shell', 'input keyevent 4'); await sleep(1200); };
async function until(f, m, tries = 60) { for (let i = 0; i < tries; i++) { try { if (await f()) return ok(true, m); } catch (e) { /* not yet */ } await sleep(1000); } ok(false, m); }

let ws, n = 0; const waiting = {};
async function connect() {
  const pid = adb('shell', 'pidof ' + APP);
  adb('forward', 'tcp:9333', 'localabstract:webview_devtools_remote_' + pid);
  const page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find(x => x.url.includes('/fareflow/'));
  ws = new WebSocket(page.webSocketDebuggerUrl);
  ws.onmessage = e => { const d = JSON.parse(e.data); waiting[d.id]?.(d); };
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  return true;
}
const js = expression => new Promise(r => { waiting[++n] = d => r(d.result?.result?.value); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } })); });
const visible = s => js(`!!document.querySelector('${s}')?.getClientRects().length`);
const launch = () => adb('shell', `am start -W -n ${APP}/.MainActivity`);

(async () => {
  fs.mkdirSync(out, { recursive: true });
  adb('install', '-r', apk); adb('logcat', '-c');
  launch();
  await until(connect, 'app opens the live page');
  await until(() => js('typeof FF === "object" && typeof FFAndroid === "object"'), 'page and bridge are running');
  console.log('INFO', await js('navigator.userAgent'));
  await sleep(1500); await shot('1-sign-in');
  const top = await js('getComputedStyle(document.documentElement).getPropertyValue("--app-top")');
  ok(parseFloat(top) > 10, 'status bar space is passed to the page: ' + top);
  ok(await js('innerHeight * devicePixelRatio') >= +adb('shell', 'wm size').match(/x(\d+)/)[1] - 4, 'page fills the whole screen');

  // The sign-in screen covers the app. Hide it to reach the screens behind it without a real account.
  await js('document.querySelector("#gate").hidden = true; document.documentElement.classList.remove("gated"); FF.remindOnline()');
  ok(await visible('#remind'), 'reminder shows'); await back();
  ok(!await visible('#remind') && front(), 'back closes the reminder');
  await sleep(500); await shot('2-home');
  await js('document.querySelector(".tabs [data-v=add]").click()'); await sleep(500); await shot('3-add');
  await back(); ok(await visible('#view-home') && front(), 'back goes from Add to Home');
  await js('document.querySelector(".tabs [data-v=settings]").click(); document.querySelector("#exportJson").click()'); await sleep(2500); await shot('4-saved');
  ok(/fareflow-backup-.*\.json/.test(adb('shell', 'ls /sdcard/Download')), 'backup lands in Downloads');
  ok(adb('shell', 'cat /sdcard/Download/fareflow-backup-*.json').includes('"app": "FareFlow"'), 'backup has the data');
  await js('(() => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([new Uint8Array([0, 255, 128, 10])], { type: "application/pdf" })); a.download = "bytes.pdf"; document.body.append(a); a.click(); })()'); await sleep(2000);
  ok(/^0+: 00 ff 80 0a\s/m.test(adb('shell', 'xxd -g1 /sdcard/Download/bytes.pdf')), 'pictures and PDFs are saved byte for byte');
  await js('navigator.share({ files: [new File([new Uint8Array([1, 2])], "Invoice INV-0001.pdf", { type: "application/pdf" })] })'); await sleep(3000); await shot('4b-share');
  ok(!front(), 'share menu opens'); await back(); await sleep(1000); if (!front()) launch(); await sleep(1000);
  await js('document.documentElement.dataset.theme = "night"; FF.show("home")'); await sleep(800); await shot('5-night');
  await js('setTimeout(() => window.answer = confirm("Go offline and end this shift?"), 0), 0'); await sleep(1500); await shot('6-confirm');
  await back(); ok(await js('window.answer') === false && front(), 'questions show as phone dialogs and back means no');
  await js('document.querySelector("[name=photo]").click()'); await sleep(3000); await shot('7-photo');
  ok(!front(), 'photo picker opens'); await back(); await sleep(1000); if (!front()) launch();
  await sleep(1000); await back(); ok(!front(), 'back on Home leaves the app');

  // second open with no connection
  await js('navigator.serviceWorker.ready.then(() => 1)'); await sleep(3000);
  adb('shell', 'cmd connectivity airplane-mode enable'); adb('shell', 'am force-stop ' + APP); await sleep(2000);
  launch(); await until(connect, 'opens without internet after the first time');
  await until(() => js('typeof FF === "object" && !!document.querySelector("#gate")'), 'works without internet'); await sleep(1000); await shot('8-offline');
  adb('shell', 'pm clear ' + APP); launch(); await sleep(5000); await shot('9-first-open-offline');
  ok(front(), 'first open without internet stays open');
  adb('shell', 'cmd connectivity airplane-mode disable');
  const crash = adb('logcat', '-d', '-b', 'crash'); ok(!crash.includes(APP), 'no crashes'); if (crash.includes(APP)) console.log(crash.slice(0, 3000));
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
