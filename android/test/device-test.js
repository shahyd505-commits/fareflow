// Installs the debug APK on a running emulator or phone and checks it against the live site.
// Run: node android/test/device-test.js <app-debug.apk> <output folder>     (needs adb and Node 22)
const fs = require('fs'), { APP, adb, sleep, ok, shot, front, back, until, connect, js, visible, launch, finish } = require('./phone.js');
const [apk, out] = process.argv.slice(2);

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
  finish();
})().catch(e => { console.error(e); process.exit(1); });
