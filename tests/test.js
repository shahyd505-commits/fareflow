// Browser test for accounts + sync against an in-memory fake of Supabase.
// Run: node tests/test.js . /tmp/out   (needs Playwright with Chromium)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const makeServer = require('./server.js');
const ROOT = process.argv[2], OUT = process.argv[3];
const FAKE = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
const PORT = process.env.PORT || 8765; // set PORT to run copies side by side
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const web = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(path.join(ROOT, p), (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); res.end(b); });
}).listen(PORT);
const URL_ = `http://localhost:${PORT}/`;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// 1x1 red png scaled = a "photo"
const PNG = fs.readFileSync(path.join(__dirname, 'car.png'));

(async () => {
  const browser = await chromium.launch();
  const srv = makeServer();
  async function device(configured = true, seed = null, autoDismiss = true) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.exposeBinding('__db', (src, op, args) => srv.handle(op, args));
    if (!configured) await ctx.route('**/config.js*', r => r.fulfill({ contentType: 'text/javascript', body: "window.FAREFLOW_CONFIG={supabaseUrl:'',supabaseKey:''};" }));
    if (configured) {
      await ctx.route('**/config.js*', r => r.fulfill({ contentType: 'text/javascript', body: "window.FAREFLOW_CONFIG={supabaseUrl:'https://fake.supabase.co',supabaseKey:'k'};" }));
      await ctx.route('**/vendor/supabase-*.js', r => r.fulfill({ contentType: 'text/javascript', body: FAKE }));
    }
    if (seed) await ctx.addInitScript(s => { if (!localStorage.getItem('fareflow.v1')) localStorage.setItem('fareflow.v1', s); }, JSON.stringify(seed));
    const page = await ctx.newPage();
    page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
    page.on('dialog', d => d.accept());
    if (autoDismiss) await page.addLocatorHandler(page.locator('#remindGo'), () => page.click('#remindLater')); page.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') console.log('CONSOLE', m.text()); });
    await page.goto(URL_); await page.waitForTimeout(400);
    return { ctx, page };
  }
  const shot = (p, n) => p.screenshot({ path: path.join(OUT, n + '.png') });
  const entries = p => p.evaluate(() => FF.S.entries.length);
  const live = uid => srv.db.records.filter(r => r.user_id === uid && !r.deleted);
  async function addIncome(page, amt) {
    await page.click('.tabs button[data-v=add]'); await page.fill('#amount', String(amt)); await page.click('#saveBtn'); await page.waitForTimeout(200);
  }

  // 1. phone-only mode is unchanged
  { const { ctx, page } = await device(false);
    ok(await page.isHidden('#gate').catch(() => true) && !(await page.$('#gate')), 'no sign-in screen without Supabase keys');
    await addIncome(page, 75); ok(await entries(page) === 1, 'local entry saved in phone-only mode');
    await page.click('.tabs button[data-v=settings]'); ok(await page.isHidden('#accountSect'), 'no account card in phone-only mode');
    await ctx.close(); }

  // 2. existing phone data + register
  const seed = { entries: [
    { id: 'old1', type: 'income', amount: 120, date: '2026-12-19', app: 'avas', ts: 1 },
    { id: 'old2', type: 'expense', amount: 40, date: '2026-12-19', cat: 'fuel', ts: 2 } ] };
  const A = await device(true, seed);
  let p = A.page;
  ok(await p.isVisible('#gate'), 'sign-in screen shows for a new phone');
  ok((await p.textContent('#gateNote')).includes('2 saved entries'), 'gate tells the driver their existing entries will be kept');
  await shot(p, 'gate-signin');
  await p.click('#gateSeg button[data-m=register]');
  await p.fill('#registerForm [name=full_name]', 'Shahyd Ahmed');
  await p.fill('#registerForm [name=mobile]', '777 1234');
  await p.fill('#registerForm [name=password]', 'secret12');
  await p.fill('#registerForm [name=vehicle_number]', 'p-1234');
  await p.fill('#registerForm [name=vehicle_model]', 'Toyota Axio');
  await p.fill('#registerForm [name=vehicle_color]', 'White');
  await p.setInputFiles('#registerForm [name=photo]', { name: 'car.png', mimeType: 'image/png', buffer: PNG });
  await p.waitForTimeout(300);
  await shot(p, 'gate-register');
  await p.click('#registerForm button[type=submit]'); await p.waitForTimeout(800);
  ok(await p.isHidden('#gate'), 'registered and signed in');
  const uA = srv.db.users[0];
  ok(uA.email === '9607771234@fareflow.internal', 'login uses the mobile number (+960 added)');
  const prof = srv.db.profiles[0];
  ok(prof.full_name === 'Shahyd Ahmed' && prof.mobile === '+9607771234' && prof.vehicle_number === 'P-1234' && prof.vehicle_model === 'Toyota Axio', 'driver details saved in the database');
  ok(prof.vehicle_photo && srv.db.photos[prof.vehicle_photo], 'vehicle photo uploaded');
  ok(live(uA.id).length === 2, 'existing phone entries uploaded to the account');
  ok(srv.db.user_settings.length === 1, 'settings uploaded');
  await addIncome(p, 55); await p.waitForTimeout(1800);
  ok(live(uA.id).length === 3, 'new entry syncs automatically');
  await p.click('.tabs button[data-v=settings]'); await p.click('#fold-theme summary'); await p.click('#themePick button[data-theme-id=ocean]'); await p.waitForTimeout(1800);
  ok(srv.db.user_settings[0].data.theme === 'ocean', 'theme change syncs');
  await p.waitForTimeout(300);
  ok((await p.textContent('#syncLine')).includes('All changes saved'), 'sync status says saved');
  await shot(p, 'settings-account');

  // 3. second phone, same driver
  const B = await device(true);
  let q = B.page;
  await q.fill('#loginForm [name=mobile]', '+960 7771234'); await q.fill('#loginForm [name=password]', 'wrong');
  await q.click('#loginForm button[type=submit]'); await q.waitForTimeout(300);
  ok((await q.textContent('#loginForm .formErr')).includes('Wrong mobile number or password'), 'wrong password message');
  await q.fill('#loginForm [name=password]', 'secret12'); await q.click('#loginForm button[type=submit]'); await q.waitForTimeout(800);
  ok(await q.isHidden('#gate') && await entries(q) === 3, 'second phone signs in and gets all 3 entries');
  ok(await q.evaluate(() => FF.S.theme) === 'ocean', 'second phone gets the theme');
  ok(srv.db.user_settings[0].data.theme === 'ocean', 'new phone did not overwrite settings with defaults');
  // delete on B, see it vanish on A
  await q.click('.tabs button[data-v=history]'); await q.click('.hRow[data-id=old2]'); await q.click('#popDel'); await q.click('#popDel'); await q.waitForTimeout(1800);
  ok(srv.db.records.find(r => r.id === 'old2').deleted === true, 'delete syncs as a deletion');
  await p.evaluate(() => FFCloud.sync()); await p.waitForTimeout(200);
  ok(await entries(p) === 2 && !(await p.evaluate(() => FF.S.entries.some(e => e.id === 'old2'))), 'deletion reaches the first phone');
  // edit on A while B also edits a different entry
  await p.evaluate(() => { FF.S.entries.find(e => e.id === 'old1').amount = 130; FF.persist(); FFCloud.changed(); });
  await addIncome(q, 99); await p.waitForTimeout(1800);
  await p.evaluate(() => FFCloud.sync()); await q.evaluate(() => FFCloud.sync()); await p.waitForTimeout(200);
  const sumA = await p.evaluate(() => FF.S.entries.map(e => e.id + ':' + e.amount).sort().join()), sumB = await q.evaluate(() => FF.S.entries.map(e => e.id + ':' + e.amount).sort().join());
  ok(sumA === sumB && sumA.includes('old1:130') && sumA.includes(':99'), 'both phones end up with the same data');

  // 4. offline
  srv.db.online = false; await p.context().setOffline(true);
  await addIncome(p, 33); await p.waitForTimeout(1800);
  await p.click('.tabs button[data-v=settings]');
  ok((await p.textContent('#syncLine')).includes('waiting to upload'), 'offline: change kept and shown as waiting');
  ok(await entries(p) === 4, 'offline entry saved on phone');
  srv.db.online = true; await p.context().setOffline(false); await p.waitForTimeout(1000);
  ok(live(uA.id).length === 4, 'offline entry uploads when back online');

  // 5. shift (online/offline button) syncs
  // logging income earlier already started the cycle automatically
  if (!(await p.evaluate(() => !!FF.S.online))) await p.click('#shiftBtn');
  await p.waitForTimeout(1600);
  ok(srv.db.user_settings[0].data.online?.id, 'active shift syncs');
  await p.click('#shiftBtn'); await p.click('#shiftEnd'); await p.click('#shiftEndYes'); await p.waitForTimeout(1600);
  ok(srv.db.records.some(r => r.kind === 'shift'), 'finished shift saved as a record');

  // 6. another driver + duplicate mobile + admin
  const C = await device(true);
  let r = C.page;
  await r.click('#gateSeg button[data-m=register]');
  await r.fill('#registerForm [name=full_name]', 'Ali Driver'); await r.fill('#registerForm [name=mobile]', '7771234');
  await r.fill('#registerForm [name=password]', 'pass123'); await r.fill('#registerForm [name=vehicle_number]', 'C 9999');
  await r.click('#registerForm button[type=submit]'); await r.waitForTimeout(500);
  ok((await r.textContent('#registerForm .formErr')).includes('already registered'), 'same mobile cannot register twice');
  await r.fill('#registerForm [name=mobile]', '9876543'); await r.click('#registerForm button[type=submit]'); await r.waitForTimeout(800);
  const uC = srv.db.users[1];
  ok(await r.isHidden('#gate') && await entries(r) === 0, 'second driver starts with their own empty data');
  await r.click('.tabs button[data-v=settings]');
  ok(await r.isHidden('#adminSect'), 'drivers list hidden from normal drivers');
  srv.db.profiles[0].is_admin = true;
  await p.reload(); await p.waitForTimeout(900);
  await p.click('.tabs button[data-v=settings]'); await p.waitForTimeout(400);
  ok(await p.isVisible('#adminSect'), 'admin sees the drivers list');
  ok((await p.textContent('#driverCount')).startsWith('2 registered'), 'drivers list shows both drivers');
  await p.click('#adminSect summary'); await p.fill('#driverSearch', 'c 99'); await p.waitForTimeout(200);
  ok((await p.$$('.driver')).length === 1, 'search by vehicle number works');
  await p.fill('#driverSearch', ''); await p.waitForTimeout(300);
  await p.locator('#adminSect').scrollIntoViewIfNeeded(); await shot(p, 'admin-drivers');
  await p.click(`[data-reset="${uC.id}"]`); await p.fill('#sheet [name=password]', 'reset99'); await p.click('#sheet button[type=submit]'); await p.waitForTimeout(300);
  ok(uC.password === 'reset99', 'admin reset a driver password');
  // edit details
  await r.click('#editProfile'); await r.fill('#sheet [name=vehicle_model]', 'Honda Fit'); await r.click('#sheet button[type=submit]'); await r.waitForTimeout(300);
  ok(srv.db.profiles[1].vehicle_model === 'Honda Fit', 'driver edits their vehicle details');
  ok(live(uA.id).every(x => x.user_id === uA.id) && srv.db.records.filter(x => x.user_id === uC.id).length === 0, 'drivers data kept separate');

  // 7. sign out
  await r.click('#signOut'); await r.waitForTimeout(500);
  ok(await r.isVisible('#gate') && await entries(r) === 0, 'sign out shows sign-in and clears phone data');
  await r.fill('#loginForm [name=mobile]', '9876543'); await r.fill('#loginForm [name=password]', 'reset99'); await r.click('#loginForm button[type=submit]'); await r.waitForTimeout(600);
  ok(await r.isHidden('#gate'), 'driver signs in with the reset password');

  // 8. reopening offline keeps you signed in
  srv.db.online = false;
  await p.reload().catch(() => {}); await p.waitForTimeout(600);
  ok(await p.isHidden('#gate').catch(() => false) && await entries(p) === 4, 'signed-in phone opens with its data when the server is unreachable');
  srv.db.online = true;


  // 9. settings tidy-up: folds, fixed ride apps with toggles, no zoom, docked tab bar
  { const old = { apps: [{ id: 'avas', name: 'Avas ride', color: '#111' }, { id: 'x1', name: 'Nala taxi', color: '#222' }, { id: 'zz', name: 'My Own App', color: '#333' }],
      entries: [{ id: 'z1', type: 'income', amount: 10, date: '2026-12-19', app: 'zz', ts: 1 }] };
    const { ctx, page } = await device(false, old);
    ok(await page.evaluate(() => FF.S.apps.map(a => a.id).join()) === 'avas,nala,random', 'old app list maps to the fixed list (Avas Ride, Nala Taxi), Random Rides on');
    ok(await page.evaluate(() => FF.S.apps[0].name) === 'Avas Ride', 'app names come from the fixed list');
    await page.click('.tabs button[data-v=history]');
    ok((await page.textContent('#historyList')).includes('My Own App'), 'entries for a removed custom app keep their name');
    await page.click('.tabs button[data-v=settings]');
    ok(!(await page.$('#newApp')), 'no way to add a new ride app');
    ok(await page.isHidden('#appsEdit'), 'settings sections start collapsed');
    ok((await page.textContent('#sv-apps')) === '3 on', 'collapsed section shows a summary');
    await page.waitForTimeout(400); await shot(page, 'settings-collapsed');
    await page.click('#fold-apps summary');
    ok((await page.$$('#appsEdit .switch')).length === 8, 'all 8 ride apps listed with switches');
    const names = await page.$$eval('#appsEdit li span', els => els.map(e => e.textContent.trim()).join('|'));
    ok(names === 'Avas Ride|Nala Taxi|Salhi Ride|Quick MV|Eeezap|Gaadiya App|GoRide|Random Rides', 'ride apps in the requested order: ' + names);
    await page.click('#appsEdit [data-app=goride]'); await page.click('#appsEdit [data-app=nala]'); await page.click('#appsEdit [data-app=random]');
    ok(await page.evaluate(() => FF.S.apps.map(a => a.id).join()) === 'avas,goride', 'switches turn apps on and off');
    await page.click('#appsEdit [data-app=avas]'); await page.click('#appsEdit [data-app=goride]');
    ok(await page.evaluate(() => FF.S.apps.map(a => a.id).join()) === 'goride', 'last app cannot be turned off');
    await page.click('#appsEdit [data-app=avas]');
    await shot(page, 'settings-apps');
    await page.click('.tabs button[data-v=add]');
    ok((await page.$$eval('#appChips button', b => b.map(x => x.textContent).join('|'))) === 'Avas Ride|GoRide', 'fare form shows only apps that are on');
    ok((await page.getAttribute('meta[name=viewport]', 'content')).includes('user-scalable=no'), 'zoom turned off');
    const fs16 = await page.$$eval('input:not([type=file]):not([type=hidden])', els => Math.min(...els.map(e => parseFloat(getComputedStyle(e).fontSize))) + 'px');
    ok(fs16 === '16px', 'inputs are 16px so phones do not zoom on focus');
    const bar = await page.$eval('.tabs', e => { const r = e.getBoundingClientRect(); return [r.bottom, innerHeight]; });
    ok(Math.abs(bar[0] - bar[1]) < 1, 'tab bar sits on the bottom edge');
    await ctx.close(); }


  // 10. ride cycle: status button, reminder on open, auto-online on income, iPhone-safe layout
  { const { ctx, page } = await device(false, null, false);
    ok(await page.isVisible('#remind'), 'reminder pops up when the app opens offline');
    ok((await page.textContent('#shiftBtn')).trim() === 'Offline', 'status button says Offline');
    await page.waitForTimeout(400); await shot(page, 'remind');
    await page.click('#remindGo'); await page.waitForTimeout(200);
    ok(await page.isHidden('#remind') && await page.evaluate(() => !!FF.S.online), 'Go online on the reminder starts the cycle');
    ok((await page.textContent('#shiftBtn')).trim().startsWith('Online'), 'status button says Online');
    // end the shift, then log an expense (stays offline) and an income (goes online)
    await page.click('#shiftBtn'); await page.click('#shiftEnd'); await page.click('#shiftEndYes'); await page.waitForTimeout(200);
    ok(await page.evaluate(() => !FF.S.online), 'went offline');
    await page.click('.tabs button[data-v=add]'); await page.click('#typeSeg [data-t=expense]'); await page.fill('#amount', '20'); await page.click('#saveBtn'); await page.waitForTimeout(200);
    ok(await page.evaluate(() => !FF.S.online), 'an expense does not start the cycle');
    await page.click('.tabs button[data-v=add]'); await page.fill('#amount', '30'); await page.fill('#date', '2026-01-02'); await page.click('#saveBtn'); await page.waitForTimeout(200);
    ok(await page.evaluate(() => !FF.S.online), 'an income for a past day does not start the cycle');
    await page.click('.tabs button[data-v=add]'); await page.fill('#amount', '45'); await page.click('#saveBtn'); await page.waitForTimeout(200);
    const st = await page.evaluate(() => ({ on: FF.S.online, e: FF.S.entries.find(x => x.amount === 45) }));
    ok(st.on && st.e.shift === st.on.id, 'saving an income starts the cycle and joins it');
    ok((await page.textContent('#shiftBtn')).trim().startsWith('Online'), 'button flips to Online after the income');
    await page.reload(); await page.waitForTimeout(700);
    ok(await page.isHidden('#remind'), 'no reminder when already online');
    // layout: page never scrolls, only the content does; tab bar does not move
    await page.click('.tabs button[data-v=settings]'); await page.click('#fold-routes summary'); await page.waitForTimeout(300);
    const before = await page.$eval('.tabs', e => e.getBoundingClientRect().bottom);
    const m = await page.evaluate(() => { const m = document.querySelector('main'); m.scrollTop = 99999; window.scrollTo(0, 99999);
      return { doc: document.scrollingElement.scrollTop, main: m.scrollTop, mainScrollable: m.scrollHeight > m.clientHeight }; });
    const after = await page.$eval('.tabs', e => e.getBoundingClientRect().bottom);
    ok(m.doc === 0 && m.main > 0 && m.mainScrollable, 'only the content area scrolls, not the page');
    ok(before === after, 'tab bar stays put while scrolling');
    await ctx.close(); }
  // signed-in phone: reminder after sign-in
  { const E = await device(true, null, false); const pg = E.page;
    await pg.fill('#loginForm [name=mobile]', '9876543'); await pg.fill('#loginForm [name=password]', 'reset99'); await pg.click('#loginForm button[type=submit]'); await pg.waitForTimeout(800);
    ok(await pg.isVisible('#remind'), 'reminder shows after signing in');
    await E.ctx.close(); }


  // 11. routes grouped by start, edit mode, From × To picker
  { const { ctx, page } = await device(false, { theme: 'night', routes: [...['Malé × Malé','Malé × PH 1','Malé × PH 2','Malé × T 1','Malé × T 2','Malé × T 3','PH 1 × T 1','PH 1 × T 2','PH 1 × T 3','PH 2 × T 1','PH 2 × T 2','PH 2 × T 3','PH 1 × PH 2'].map((n, i) => ({ id: 'r' + (i + 1), name: n })), { id: 'rb', name: 'BONUS' }],
      entries: [{ id: 'e1', type: 'income', amount: 50, date: '2026-12-19', app: 'avas', route: 'r2', ts: 1 }, { id: 'eb', type: 'income', amount: 100, date: '2026-12-19', app: 'avas', route: 'rb', ts: 2 }] });
    ok(await page.evaluate(() => { const e = FF.S.entries.find(x => x.id === 'eb'); return e.bonus === true && !e.route && !FF.S.routes.some(x => x.id === 'rb'); }), 'old BONUS route becomes a bonus entry and the chip is gone');
    await page.click('.tabs button[data-v=settings]'); await page.click('#fold-routes summary'); await page.waitForTimeout(300);
    const groups = await page.$$eval('#routesEdit .rfrom', els => els.map(e => e.textContent).join('|'));
    ok(groups === 'Malé ↔|PH 1 ↔|PH 2 ↔', 'routes grouped (both ways): ' + groups);
    ok((await page.$$('#routesEdit .rchip')).length === 13, 'all 13 routes kept');
    await page.locator('#fold-routes').scrollIntoViewIfNeeded(); await page.waitForTimeout(200); await shot(page, 'routes');
    await page.click('#routesEdit [data-route=r1]');
    ok(await page.evaluate(() => FF.S.routes.length) === 13, 'tapping a route outside edit mode does nothing');
    await page.click('#routeEditBtn'); await page.waitForTimeout(250); await shot(page, 'routes-edit');
    await page.click('#routesEdit [data-route=r1]');
    ok(await page.evaluate(() => !FF.S.routes.some(r => r.id === 'r1')), 'edit mode removes a route');
    await page.click('#routesEdit [data-route=r2]');
    ok(await page.evaluate(() => !FF.S.routes.some(r => r.id === 'r2')), 'removing a used route asks first, then removes');
    await page.click('#routeEditBtn');
    await page.selectOption('#routeFrom', 'T 1'); await page.selectOption('#routeTo', 'PH 1'); await page.click('#addRouteForm .routePick button');
    ok(await page.evaluate(() => !FF.S.routes.some(r => r.name === 'T 1 × PH 1')), 'reverse duplicate (PH 1 × T 1) is not added again');
    await page.selectOption('#routeFrom', 'T 1'); await page.selectOption('#routeTo', 'T 2'); await page.click('#addRouteForm .routePick button');
    ok(await page.evaluate(() => FF.S.routes.some(r => r.name === 'T 1 × T 2')), 'From × To picker adds a route');
    await page.fill('#newRoute', 'Airport run'); await page.press('#newRoute', 'Enter');
    ok(await page.evaluate(() => FF.S.routes.some(r => r.name === 'Airport run')), 'custom route name can still be added');
    ok((await page.$$eval('#routesEdit .rfrom', els => els.map(e => e.textContent).join('|'))).includes('T 1 (International) ↔'), 'new place gets its own group, with terminal name');
    await ctx.close(); }


  // 12. goal bubble and chart bubbles
  { const d0 = new Date(), iso = d => d.toISOString().slice(0, 10), loc = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const t = loc(d0), y = loc(new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - 1));
    const E = (id, amt, date) => ({ id, type: 'income', amount: amt, date, app: 'avas', ts: 1 });
    const { ctx, page } = await device(false, { theme: 'night', goals: { day: 500, week: 0, month: 0 },
      entries: [E('a', 100, t), E('b', 120, t), E('c', 80, t), E('d', 250, y), E('e', 200, y), { id: 'x', type: 'expense', amount: 40, date: t, cat: 'fuel', ts: 2 }] });
    ok(!(await page.$('#chart .peak')), 'no total label on the chart');
    await page.click('#goalRing'); await page.waitForTimeout(250);
    ok(await page.isVisible('#view-home') && await page.isVisible('#pop'), 'goal circle opens a bubble, not Settings');
    const g = await page.textContent('#pop');
    ok(g.includes('Daily goal') && g.includes('Today') && g.includes('Yesterday') && g.includes('300.00') && g.includes('450.00') && g.includes('60%') && g.includes('90%'), 'bubble compares today and yesterday against the goal');
    ok(g.includes('150.00') && g.includes('less than yesterday'), 'bubble shows the difference from yesterday');
    await shot(page, 'goal-bubble');
    await page.click('.top h1'); await page.waitForTimeout(150);
    ok(await page.isHidden('#pop'), 'tapping elsewhere closes the bubble');
    await page.click(`#chart .col[data-day="${t}"]`); await page.waitForTimeout(250);
    const b = await page.textContent('#pop');
    ok(b.includes('Today') && b.includes('MVR 300.00') && b.includes('3 trips') && b.includes('40.00 spent'), 'tapping a bar shows that day in a bubble: ' + b.trim());
    await shot(page, 'bar-bubble');
    await page.click(`#chart .col[data-day="${y}"]`); await page.waitForTimeout(150);
    ok((await page.textContent('#pop')).includes('MVR 450.00'), 'tapping another bar switches the bubble');
    await page.click('#goalRing'); await page.waitForTimeout(200); await page.click('#popEditGoal'); await page.waitForTimeout(300);
    ok(await page.isVisible('#view-settings') && await page.isVisible('.goals'), '"Change goal" in the bubble opens the goals setting');
    await ctx.close(); }


  // 13. every dashboard number explains itself in a bubble
  { const d0 = new Date(), loc = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const t = loc(d0), y = loc(new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - 1));
    const at = h => { const x = new Date(d0); x.setHours(h, 10, 0, 0); return x.getTime(); };
    const E = (id, amt, date, app, route, h) => ({ id, type: 'income', amount: amt, date, app, route, ts: at(h) });
    const routes = [{ id: 'r1', name: 'Malé × Malé' }, { id: 'r4', name: 'Malé × T 1' }];
    const { ctx, page } = await device(false, { theme: 'night', routes, goals: { day: 500 },
      shifts: [{ id: 's1', date: t, start: at(16), end: at(16) + 4 * 3600e3 }, { id: 's0', date: y, start: at(16) - 864e5, end: at(16) - 864e5 + 5 * 3600e3 }],
      entries: [E('a', 100, t, 'avas', 'r4', 18), E('b', 25, t, 'avas', 'r1', 18), E('c', 30, t, 'nala', 'r1', 19), E('d', 25, t, 'avas', 'r1', 18),
        E('e', 200, y, 'avas', 'r4', 20), E('f', 30, y, 'nala', 'r1', 21),
        { id: 'x', type: 'expense', amount: 40, date: t, cat: 'fuel', ts: at(17) }, { id: 'x2', type: 'expense', amount: 20, date: y, cat: 'fuel', ts: at(17) }] });
    const tip = async (sel, must, name) => { await page.click(sel); await page.waitForTimeout(180);
      const txt = (await page.textContent('#pop')) || ''; const vis = await page.isVisible('#pop');
      ok(vis && must.every(m => txt.includes(m)), name + (vis && must.every(m => txt.includes(m)) ? '' : ' :: ' + txt.replace(/\s+/g, ' ')));
      if (name.startsWith('[shot]')) await shot(page, 'tip-' + sel.replace(/[^a-z]/g, '').slice(0, 12));
      await page.click('.top h1'); await page.waitForTimeout(120); };
    await tip('.big[data-tip=net]', ['Net profit', '140.00', '+180.00', '−40.00', 'vs the day before'], '[shot] net profit bubble: income − expenses, vs day before');
    await tip('[data-tip=inc]', ['Avas Ride', '150.00', '83%', 'Nala Taxi', '50.00'], 'income bubble splits by ride app and compares');
    await tip('[data-tip=exp]', ['Fuel', '40.00', 'Share of income', '22%', '100%'], 'expenses bubble: categories, share of income, change');
    await tip('[data-tip=trips]', ['Trips', 'Avg fare', '45.00', 'Trips per hour', '1.0', 'Busiest hour', '▲ 2', '(2)'], '[shot] trips bubble: avg fare, trips/hour, busiest hour, vs before');
    await tip('[data-tip=avg]', ['Highest fare', '100.00', 'Lowest fare', '25.00', '▼'], 'avg per trip bubble: highest, lowest, vs before');
    await tip('[data-tip=margin]', ['Profit margin', '78%', 'of every MVR 100', 'pts'], 'profit margin bubble explains in plain words');
    await tip('[data-tip=routes]', ['Top routes', 'Malé × Malé', '3×', 'Malé × T 1', 'avg 100.00'], 'top route bubble lists routes with avg fare');
    await tip('#bento [data-tip=hours]', ['Time online', '4h 00m', 'Income per hour', '45.00', 'Shifts', '1'], 'per hour bubble: time online, per-hour income and trips');
    await tip('.appRow[data-arg=avas]', ['Avas Ride', '150.00', 'Trips', '75%', 'Top routeMalé × Malé', 'vs the day before'], '[shot] ride app row bubble');
    await tip('.routeRow[data-arg=r4]', ['Malé × T 1', '1 trip', 'Avg fare', '100.00', 'Mostly on', 'Avas Ride', '1 trip the day before'], 'route row bubble');
    await tip('.legend [data-arg=fuel]', ['Fuel', 'Times', 'Avg each', '40.00', '+100%'], 'expense row bubble');
    // week view still works
    await page.click('#periodSeg [data-p=week]');
    await tip('.big[data-tip=net]', ['Net profit', 'Per driving day', 'last week'], 'week view: per driving day and vs last week');
    await ctx.close(); }


  // 14. calendar: day bubble, day report, month report
  { const d0 = new Date(), loc = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const day = n => new Date(d0.getFullYear(), d0.getMonth(), n), at = (k, h) => { const x = new Date(k + 'T00:00'); x.setHours(h, 5); return x.getTime(); };
    const k1 = loc(day(1)), k2 = loc(day(2)), k8 = loc(day(8));
    const E = (id, amt, date, app, route, h) => ({ id, type: 'income', amount: amt, date, app, route, ts: at(date, h) });
    const routes = [{ id: 'r1', name: 'Malé × Malé' }, { id: 'r4', name: 'Malé × T 1' }];
    const { ctx, page } = await device(false, { theme: 'night', routes, goals: { day: 200, month: 3000 },
      shifts: [{ id: 's2', date: k2, start: at(k2, 16), end: at(k2, 21) }],
      entries: [E('a', 100, k2, 'avas', 'r4', 17), E('b', 25, k2, 'avas', 'r1', 18), E('c', 30, k2, 'nala', 'r1', 20), { id: 'x', type: 'expense', amount: 40, date: k2, cat: 'fuel', note: 'full tank', ts: at(k2, 16) },
        E('d', 80, k1, 'avas', 'r1', 19), E('e', 300, k8, 'nala', 'r4', 22)] });
    await page.click('.tabs button[data-v=calendar]'); await page.waitForTimeout(300);
    await page.click(`#calGrid [data-day="${k2}"]`); await page.waitForTimeout(200);
    const b = await page.textContent('#pop');
    ok(await page.isVisible('#view-calendar') && b.includes('Net 115.00') && b.includes('+155.00') && b.includes('−40.00') && b.includes('avg 51.67') && b.includes('5h 00m') && b.includes('See more'), 'tapping a calendar day opens a details bubble: ' + b.replace(/\s+/g, ' '));
    await shot(page, 'cal-bubble');
    await page.click('#popMore'); await page.waitForTimeout(300);
    const r = await page.textContent('#report');
    ok(await page.isVisible('#report') && r.includes('Day report') && r.includes('115.00') && r.includes('Vs the day before') && r.includes('Daily goal') && r.includes('78%'), 'See more opens the full day report with comparisons');
    ok(r.includes('Income per hour') && r.includes('31.00') && r.includes('Fares (3)') && r.includes('Malé × T 1') && r.includes('full tank') && r.includes('Expenses (1)'), 'day report: time on the road, every fare and expense');
    await shot(page, 'day-report');
    await page.evaluate(() => document.querySelector('#rContent').scrollTop = 600); await page.waitForTimeout(150); await shot(page, 'day-report-2');
    await page.click('#rClose'); await page.waitForTimeout(150);
    ok(await page.isHidden('#report'), 'report closes');
    await page.click('#calTotals'); await page.waitForTimeout(300);
    const mr = await page.textContent('#report');
    ok(mr.includes('Month report') && mr.includes('Vs last month') && mr.includes('Days driven') && mr.includes('Best days') && mr.includes('Best weekdays') && mr.includes('Monthly goal') && mr.includes('Ride apps') && mr.includes('Top routes'), 'monthly net profit card opens the full month report');
    ok(mr.includes('495.00') && mr.includes('535.00') && mr.includes('Highest fare') && mr.includes('300.00') && (await page.$$('#report .spark i')).length >= 28, 'month report numbers and daily chart');
    await shot(page, 'month-report');
    await page.evaluate(() => document.querySelector('#rContent').scrollTop = 700); await page.waitForTimeout(150); await shot(page, 'month-report-2');
    await page.click('#rClose');
    const k5 = loc(day(5));
    await page.click(`#calGrid [data-day="${k5}"]`); await page.waitForTimeout(150);
    ok((await page.textContent('#pop')).includes('Nothing logged'), 'empty day says so');
    await page.click('#popAdd'); await page.waitForTimeout(200);
    ok(await page.isVisible('#view-add') && (await page.inputValue('#date')) === k5, 'log for this day opens the form on that date');
    await ctx.close(); }

  // 15. history: day cards, entry bubble with edit and delete
  { const d0 = new Date(), loc = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const ago = n => loc(new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - n)), at = (k, h) => { const x = new Date(k + 'T00:00'); x.setHours(h, 5); return x.getTime(); };
    const k0 = ago(0), k1 = ago(1);
    const routes = [{ id: 'r1', name: 'Malé × Malé' }, { id: 'r4', name: 'Malé × T 1' }];
    const many = [];
    for (let i = 2; i < 40; i++) many.push({ id: 'm' + i, type: 'income', amount: 30, date: ago(i), app: 'avas', route: 'r1', ts: at(ago(i), 20) });
    const { ctx, page } = await device(false, { routes, entries: [
      { id: 'h1', type: 'income', amount: 60, date: k0, app: 'avas', route: 'r1', ts: at(k0, 18) },
      { id: 'h2', type: 'income', amount: 120, date: k0, app: 'nala', route: 'r4', ts: at(k0, 19) },
      { id: 'hx', type: 'expense', amount: 50, date: k0, cat: 'fuel', note: 'full tank', ts: at(k0, 17) },
      { id: 'h3', type: 'income', amount: 40, date: k1, app: 'avas', route: 'r1', ts: at(k1, 21) }, ...many] });
    await page.click('.tabs button[data-v=history]'); await page.waitForTimeout(250);
    const first = await page.textContent('.hDay');
    ok((await page.$$('.hDay')).length === 30 && first.includes('Today') && first.includes('130.00') && first.includes('2 trips'), 'history shows one card per day with net and trips: ' + first.replace(/\s+/g, ' ').slice(0, 90));
    ok(await page.isVisible('#histMore') && (await page.$$('.hMonth')).length >= 1, 'month headers and show-more button');
    await shot(page, 'history');
    await page.click('#histMore'); await page.waitForTimeout(150);
    ok((await page.$$('.hDay')).length === 40 && await page.isHidden('#histMore'), 'show earlier days loads the rest');
    await page.click('.hRow[data-id=h2]'); await page.waitForTimeout(200);
    const b = await page.textContent('#pop');
    ok(await page.isVisible('#view-history') && b.includes('Nala') && b.includes('+120.00') && b.includes('Malé × T 1') && b.includes('Share of the day') && b.includes('Edit') && b.includes('Delete'), 'tapping an entry opens a details bubble, not the form: ' + b.replace(/\s+/g, ' '));
    await shot(page, 'history-entry');
    await page.click('#popEdit'); await page.waitForTimeout(200);
    ok(await page.isVisible('#view-add') && (await page.inputValue('#amount')) === '120', 'Edit opens the entry in the form');
    await page.click('#cancelEdit'); await page.waitForTimeout(200);
    await page.click('.hRow[data-id=hx]'); await page.waitForTimeout(150);
    const bx = await page.textContent('#pop');
    ok(bx.includes('this month') && bx.includes('full tank'), 'expense bubble shows month total for the type and the note');
    await page.click('#popDel'); await page.waitForTimeout(100);
    ok((await page.textContent('#popDel')).includes('Tap again') && await page.evaluate(() => FF.S.entries.some(e => e.id === 'hx')), 'first Delete tap only asks to confirm');
    await page.click('#popDel'); await page.waitForTimeout(200);
    ok(!(await page.evaluate(() => FF.S.entries.some(e => e.id === 'hx'))) && await page.isHidden('#pop') && !(await page.$('.hRow[data-id=hx]')), 'second tap deletes the entry');
    await page.click('.hDay .hHead'); await page.waitForTimeout(150);
    ok((await page.textContent('#pop')).includes('See more'), 'tapping a day header opens the day bubble');
    await ctx.close(); }


  // 16. bonus box and Random Rides
  { const { ctx, page } = await device(false, { routes: [{ id: 'r1', name: 'Malé × Malé' }] });
    ok(await page.evaluate(() => FF.S.apps.some(a => a.id === 'random' && a.name === 'Random Rides')), 'Random Rides is switched on for existing drivers');
    await page.click('.tabs button.fab, .tabs [data-v=add]'); await page.waitForTimeout(250);
    ok(await page.isVisible('#bonus') && (await page.textContent('#appChips')).includes('Random Rides'), 'bonus box under amount, Random Rides chip');
    await page.click('#appChips [data-id=avas]'); await page.click('#routeChips [data-id=r1]');
    await page.fill('#amount', '60'); await page.fill('#bonus', '25'); await page.click('#saveBtn'); await page.waitForTimeout(300);
    const es = await page.evaluate(() => FF.S.entries.map(e => ({ a: e.amount, b: !!e.bonus, r: e.route || '', app: e.app })));
    ok(es.length === 2 && es.some(e => e.a === 60 && !e.b && e.r === 'r1') && es.some(e => e.a === 25 && e.b && !e.r && e.app === 'avas'), 'fare + bonus saves the fare and a separate bonus: ' + JSON.stringify(es));
    ok((await page.textContent('#incTotal')) === '85.00' && (await page.textContent('#tripTotal')) === '1', 'income includes the bonus, trips do not count it');
    ok((await page.textContent('#bento')).includes('60.00'), 'avg per trip leaves the bonus out');
    await page.click('.tabs [data-v=add]'); await page.waitForTimeout(200);
    await page.click('#appChips [data-id=random]'); await page.fill('#bonus', '40'); await page.click('#saveBtn'); await page.waitForTimeout(300);
    ok(await page.evaluate(() => FF.S.entries.filter(e => e.bonus).length === 2 && FF.S.entries.length === 3), 'a bonus on its own saves without a fare');
    await page.click('.tabs [data-v=add]'); await page.waitForTimeout(200);
    await page.click('#appChips [data-id=random]'); await page.click('#routeChips [data-id=r1]'); await page.fill('#amount', '35'); await page.click('#saveBtn'); await page.waitForTimeout(300);
    ok(await page.evaluate(() => FF.S.entries.some(e => e.app === 'random' && e.amount === 35 && !e.bonus)), 'Random Rides fare saves');
    await page.click('.tabs [data-v=history]'); await page.waitForTimeout(250);
    ok((await page.textContent('#historyList')).includes('Bonus') && (await page.textContent('#historyList')).includes('Random Rides'), 'history labels bonuses and Random Rides');
    const bid = await page.evaluate(() => FF.S.entries.find(e => e.bonus && e.amount === 25).id);
    await page.click(`.hRow[data-id="${bid}"]`); await page.waitForTimeout(150); await page.click('#popEdit'); await page.waitForTimeout(200);
    ok(await page.isHidden('#routeWrap') && await page.isHidden('#bonusWrap') && (await page.textContent('#amountLbl')).includes('Bonus amount'), 'editing a bonus hides routes and shows it as a bonus');
    await page.fill('#amount', '30'); await page.click('#saveBtn'); await page.waitForTimeout(250);
    ok(await page.evaluate(id => { const e = FF.S.entries.find(x => x.id === id); return e.bonus && e.amount === 30; }, bid), 'edited bonus stays a bonus');
    await page.click('.tabs [data-v=add]'); await page.waitForTimeout(200);
    await page.click('#saveBtn'); await page.waitForTimeout(150);
    ok(await page.evaluate(() => FF.S.entries.length === 4), 'empty form does not save');
    await page.click('#appChips [data-id=avas]'); await page.fill('#amount', ''); await page.fill('#bonus', '');
    await shot(page, 'bonus-form');
    await ctx.close(); }


  // 17. hourly trip
  { const { ctx, page } = await device(false, { routes: [{ id: 'r1', name: 'Malé × Malé' }] });
    const add = async () => { await page.click('.tabs [data-v=add]'); await page.waitForTimeout(200); };
    await add();
    ok(!(await page.textContent('#appChips')).includes('Hourly') && await page.isHidden('#hourlyFields') && await page.isVisible('#amount'), 'form opens on a regular trip, hourly is not a ride app');
    await page.click('#tripSeg [data-k=hourly]');
    ok(await page.isVisible('#rate') && await page.isHidden('#amount') && await page.isHidden('#appChips') && await page.isHidden('#routeChips') && await page.isVisible('#bonus'), 'hourly trip asks for rate, time and bonus only');
    await page.fill('#rate', '150'); await page.click('#saveBtn'); await page.waitForTimeout(150);
    ok(await page.evaluate(() => FF.S.entries.length === 0), 'no time taken: not saved');
    await page.fill('#start', '22:50'); await page.click('#saveBtn'); await page.waitForTimeout(150);
    ok(await page.evaluate(() => FF.S.entries.length === 0) && (await page.textContent('#toast')).includes('end time') && await page.isHidden('#hrs'), 'start without end: not saved, no hours and minutes boxes');
    await page.fill('#end', '01:10'); await page.fill('#bonus', '50');
    ok((await page.textContent('#hourlyFare')).includes('Ends the next day'), 'end before start counts as the next day');
    ok((await page.textContent('#hourlyFare')).includes('400.00'), 'fare + bonus worked out while typing');
    await shot(page, 'hourly-form');
    await page.click('#saveBtn'); await page.waitForTimeout(300);
    const es = await page.evaluate(() => FF.S.entries.map(e => ({ a: e.amount, r: e.rate, m: e.mins, b: !!e.bonus, app: e.app })));
    ok(es.length === 2 && es.some(e => e.a === 350 && e.r === 150 && e.m === 140 && !e.b && e.app === 'hourly') && es.some(e => e.a === 50 && e.b && e.app === 'hourly'), 'saves fare and bonus: ' + JSON.stringify(es));
    ok((await page.textContent('#hourlyCard')).includes('1 trip') && (await page.textContent('#hourlyCard')).includes('150.00 per hour') && !(await page.textContent('#perApp')).includes('Hourly') && !(await page.textContent('#perRoute')).includes('No route'), 'dashboard shows hourly trips apart from ride apps and routes');
    await add();
    ok(await page.isVisible('#amount') && await page.$eval('#appChips .on', b => b.dataset.id) === 'avas', 'next entry starts on a regular trip');
    await page.fill('#amount', '60'); await page.click('#saveBtn'); await page.waitForTimeout(300);
    ok((await page.textContent('#tripTotal')) === '2' && (await page.textContent('#bento')).includes('60.00') && (await page.textContent('#incTotal')) === '460.00', 'counts as a trip and income, not in the average fare');
    await add(); await page.click('#tripSeg [data-k=hourly]');
    ok((await page.inputValue('#rate')) === '150', 'last hourly rate is filled in');
    await page.click('.tabs [data-v=home]'); await page.click('#hourlyCard .appRow'); await page.waitForTimeout(150);
    ok((await page.textContent('#pop')).includes('2h 20m'), 'hourly bubble shows the time driven');
    await page.click('.tabs [data-v=history]'); await page.waitForTimeout(200);
    const id = await page.evaluate(() => FF.S.entries.find(e => e.rate).id);
    ok((await page.textContent(`.hRow[data-id="${id}"]`)).includes('2h 20m × 150.00/h'), 'history shows time and rate');
    await page.click(`.hRow[data-id="${id}"]`); await page.click('#popEdit'); await page.waitForTimeout(200);
    ok((await page.inputValue('#start')) === '22:50' && (await page.inputValue('#end')) === '01:10' && await page.isHidden('#bonusWrap'), 'edit fills in rate and time');
    await page.fill('#end', '01:30'); await page.click('#saveBtn'); await page.waitForTimeout(200);
    ok(await page.evaluate(i => { const e = FF.S.entries.find(x => x.id === i); return e.amount === 400 && e.mins === 160; }, id), 'edited time works out the fare again');
    await page.click('.tabs [data-v=calendar]'); await page.waitForTimeout(150); await page.click('#calGrid .today'); await page.click('#popMore'); await page.waitForTimeout(150);
    ok((await page.textContent('#rContent')).includes('Fare per hour'), 'day report has an hourly section');
    await page.click('#rClose');
    // an entry from before start and end times
    await page.evaluate(i => { const e = FF.S.entries.find(x => x.id === i); FF.S.entries.push({ ...e, id: 'old', start: undefined, end: undefined, mins: 90, amount: 225 }); FF.persist(); }, id);
    await page.click('.tabs [data-v=history]'); await page.waitForTimeout(200);
    await page.click(`.hRow[data-id="${id}"]`); await page.waitForTimeout(150);
    ok((await page.textContent('#pop')).includes('10:50 PM – 1:30 AM next day'), 'bubble shows start and end'); await shot(page, 'hourly-bubble');
    await page.keyboard.press('Escape'); await page.click('.hRow[data-id=old]'); await page.waitForTimeout(150);
    ok((await page.textContent('#pop')).includes('1h 30m'), 'older entry still shows its duration');
    await page.click('#popEdit'); await page.waitForTimeout(200);
    ok(await page.isHidden('#start') && (await page.inputValue('#hrs')) === '1' && (await page.inputValue('#mins')) === '30', 'older entry edits in hours and minutes');
    await page.fill('#mins', '0'); await page.click('#saveBtn'); await page.waitForTimeout(200);
    ok(await page.evaluate(() => { const e = FF.S.entries.find(x => x.id === 'old'); return e.mins === 60 && e.amount === 150 && !e.start; }), 'older entry saves');
    await add(); await page.click('#tripSeg [data-k=hourly]'); ok(await page.isVisible('#start') && (await page.inputValue('#start')) === '', 'next hourly trip asks for start and end again');
    await ctx.close(); }

  // 18. pre-order trip
  { const { ctx, page } = await device(false, { routes: [{ id: 'r1', name: 'Malé × T 1' }] });
    const add = async () => { await page.click('.tabs [data-v=add]'); await page.waitForTimeout(200); };
    await add(); await page.click('#tripSeg [data-k=preorder]');
    ok(await page.isVisible('#amount') && await page.isVisible('#bonus') && await page.isVisible('#routeChips') && await page.isHidden('#hourlyFields') && (await page.textContent('#appChips')).includes('Random Rides'), 'pre-order asks for fare, bonus, ride app or Random Rides, and route');
    await page.click('#appChips [data-id=random]'); await page.click('#routeChips [data-id=r1]'); await page.fill('#amount', '100'); await page.fill('#bonus', '20');
    await shot(page, 'preorder-form');
    await page.click('#saveBtn'); await page.waitForTimeout(300);
    ok(await page.evaluate(() => FF.S.entries.length === 2 && FF.S.entries.every(e => e.preorder && e.app === 'random') && FF.S.entries.some(e => e.bonus && e.amount === 20) && FF.S.entries.some(e => !e.bonus && e.route === 'r1')), 'saves the fare and bonus as pre-order');
    ok((await page.textContent('#preCard')).includes('1 trip') && (await page.textContent('#preCard')).includes('120.00') && (await page.textContent('#perApp')).includes('120.00') && await page.isHidden('#hourlySect'), 'dashboard shows the pre-order card and still credits the app');
    await page.evaluate(() => document.querySelector('#preSect').scrollIntoView({ block: 'center' })); await shot(page, 'preorder-home');
    await page.click('#preCard .appRow'); await page.waitForTimeout(150);
    ok((await page.textContent('#pop')).includes('Random Rides'), 'pre-order bubble names where it came from');
    await add();
    ok(await page.$eval('#tripSeg .on', b => b.dataset.k) === 'regular', 'next entry starts on a regular trip');
    await page.fill('#amount', '50'); await page.click('#saveBtn'); await page.waitForTimeout(300);
    ok(await page.evaluate(() => !FF.S.entries.find(e => e.amount === 50).preorder), 'regular trip is not marked');
    await page.click('.tabs [data-v=history]'); await page.waitForTimeout(200);
    const id = await page.evaluate(() => FF.S.entries.find(e => e.amount === 100).id), bid = await page.evaluate(() => FF.S.entries.find(e => e.bonus).id);
    ok((await page.textContent(`.hRow[data-id="${id}"]`)).includes('Pre-order · Malé × T 1'), 'history labels it');
    const edit = async i => { await page.click(`.hRow[data-id="${i}"]`); await page.click('#popEdit'); await page.waitForTimeout(200); };
    await edit(bid); await page.fill('#amount', '25'); await page.click('#saveBtn'); await page.waitForTimeout(200);
    ok(await page.evaluate(i => { const e = FF.S.entries.find(x => x.id === i); return e.bonus && e.preorder && e.amount === 25; }, bid), 'edited bonus stays a pre-order bonus');
    await page.click('.tabs [data-v=calendar]'); await page.waitForTimeout(150); await page.click('#calGrid .today'); await page.click('#popMore'); await page.waitForTimeout(150);
    ok((await page.textContent('#rContent')).includes('Pre-order trips'), 'day report has a pre-order section');
    await page.click('#rClose'); await page.click('.tabs [data-v=history]'); await page.waitForTimeout(200);
    await edit(id); ok(await page.$eval('#tripSeg .on', b => b.dataset.k) === 'preorder', 'edit opens as pre-order');
    await page.click('#tripSeg [data-k=regular]'); await page.click('#saveBtn'); await page.waitForTimeout(200);
    ok(await page.evaluate(i => !FF.S.entries.find(x => x.id === i).preorder, id), 'a trip can be switched back to regular');
    await ctx.close(); }

  // 19. bills: receipt picture and PDF invoice
  { const seedB = { routes: [{ id: 'r1', name: 'Malé × T 1' }], shifts: [{ id: 's1', date: '2026-12-20', start: new Date(2026, 11, 20, 16).getTime(), end: new Date(2026, 11, 21, 5).getTime() }], entries: [
      { id: 'reg', type: 'income', amount: 80, app: 'avas', route: 'r1', date: '2026-12-20', shift: 's1', ts: new Date(2026, 11, 21, 1, 15).getTime() },
      { id: 'hr', type: 'income', amount: 525, rate: 150, mins: 210, app: 'hourly', date: '2026-12-20', shift: 's1', ts: new Date(2026, 11, 20, 20).getTime() },
      { id: 'pre', type: 'income', amount: 100, app: 'random', preorder: true, date: '2026-12-20', shift: 's1', ts: new Date(2026, 11, 20, 22).getTime() },
      { id: 'bon', type: 'income', bonus: true, amount: 10, app: 'avas', date: '2026-12-20', ts: new Date(2026, 11, 20, 23).getTime() },
      { id: 'exp', type: 'expense', amount: 40, cat: 'fuel', date: '2026-12-20', ts: new Date(2026, 11, 20, 23, 5).getTime() }] };
    const { ctx, page } = await device(false, seedB);
    await page.evaluate(() => localStorage.setItem('fareflow.profile', JSON.stringify({ full_name: 'Ahmed Ali', mobile: '+9607771234', vehicle_number: 'P-1234', vehicle_model: 'Toyota Axio', vehicle_color: 'White' })));
    const bill = id => page.evaluate(i => FF.S.entries.find(e => e.id === i).bill, id);
    const tap = async id => { if (await page.isVisible('#report')) await page.click('#rClose'); await page.click('.tabs [data-v=history]'); await page.click(`.hRow[data-id="${id}"]`); await page.waitForTimeout(150); };
    const saveFile = async () => { const [d] = await Promise.all([page.waitForEvent('download'), page.click('#bSave')]); const f = path.join(OUT, d.suggestedFilename()); await d.saveAs(f); return [d.suggestedFilename(), fs.readFileSync(f)]; };
    await tap('exp'); ok(!(await page.$('#popBill')), 'expenses have no Bill button');
    await tap('bon'); ok(!(await page.$('#popBill')), 'bonuses have no Bill button');
    await tap('reg'); await page.click('#popBill');
    ok(await page.inputValue('#bDate') === '2026-12-21' && await page.inputValue('#bTime') === '01:15', 'a ride after midnight is billed on its real date');
    await page.click('#bDir [data-rev="1"]'); await page.fill('#bCust', 'Aishath <b>'); await shot(page, 'bill-form'); await page.click('#billForm .primary'); await page.waitForSelector('#bPages canvas');
    let b = await bill('reg'); ok(b.k === 'R' && b.no === 1 && b.rev && b.pay === 'cash' && b.cust === 'Aishath <b>', 'receipt is kept with the ride, with the chosen direction');
    await shot(page, 'bill-receipt');
    let [n1, f1] = await saveFile(); ok(n1 === 'Receipt FF-0001.png' && f1.readUInt32BE(0) === 0x89504e47, 'receipt saves as a picture');
    await tap('reg'); ok((await page.textContent('#pop')).includes('FF-0001'), 'ride shows its receipt number'); await page.click('#popBill'); await page.waitForSelector('#bPages canvas');
    ok((await page.textContent('#rSub')).includes('FF-0001'), 'opening it again shows the same receipt');
    await tap('reg'); await page.click('#popEdit'); await page.fill('#amount', '90'); await page.click('#saveBtn'); await page.waitForTimeout(200);
    ok((await bill('reg')).no === 1, 'editing the ride keeps its receipt');
    await tap('hr'); await page.click('#popBill'); ok(!(await page.$('#bDir')), 'hourly trip asks for no direction');
    await page.click('#billKind [data-k=I]'); await page.click('#billForm .primary'); ok(!(await bill('hr')), 'invoice needs a customer name');
    await page.fill('#bCust', 'Coral Guest House'); await page.fill('#bAddr', 'Malé'); await page.click('#bPay [data-pay=due]'); await page.fill('#bAccName', 'Ahmed Ali'); await page.fill('#bAccNo', '7700000000000');
    await page.click('#bMore'); ok(await page.$$eval('[data-pick]', x => x.map(y => y.dataset.pick).join()) === 'pre', 'only rides without a bill can be added');
    await page.click('[data-pick=pre]'); ok((await page.textContent('.bSum')).includes('625.00'), 'invoice adds up the rides'); await shot(page, 'bill-invoice-form');
    await page.click('#billForm .primary'); await page.waitForSelector('#bPages canvas'); await shot(page, 'bill-invoice');
    b = await bill('pre'); ok(b.k === 'I' && b.no === 1 && b.pay === 'due' && (await bill('hr')).no === 1, 'both rides are on invoice 1');
    let [n2, f2] = await saveFile(); ok(n2 === 'Invoice INV-0001.pdf' && f2.subarray(0, 8).toString() === '%PDF-1.4', 'invoice saves as a PDF');
    await page.click('#bEdit'); await page.click('#bPay [data-pay=bank]'); await page.click('[data-pick=pre]'); await page.click('#billForm .primary'); await page.waitForSelector('#bPages canvas');
    ok(!(await bill('pre')) && (await bill('hr')).pay === 'bank' && (await bill('hr')).no === 1, 'invoice can be marked paid and a ride taken off, same number');
    await page.evaluate(() => { FF.S.entries = FF.S.entries.filter(e => e.id !== 'reg'); FF.save(); });
    await tap('pre'); await page.click('#popBill'); await page.fill('#bTrip', 'Malé to Villimalé'); await page.click('#billForm .primary'); await page.waitForSelector('#bPages canvas');
    b = await bill('pre'); ok(b.no === 2 && b.trip === 'Malé to Villimalé', 'a deleted ride\'s receipt number is not used again');
    // many rides run over several pages
    await page.evaluate(() => { for (let i = 0; i < 30; i++) FF.S.entries.push({ id: 'm' + i, type: 'income', amount: 60 + i, app: 'avas', route: 'r1', date: '2026-12-10', ts: 1.7655e12 + i, bill: { k: 'I', no: 9, cust: 'Long list', pay: 'cash', issued: '2026-12-21', date: '2026-12-10' } }); FF.save(); FF.refresh(); });
    await tap('m0'); await page.click('#popBill'); await page.waitForSelector('#bPages canvas');
    const [, f3] = await saveFile(); ok(await page.$$eval('#bPages canvas', x => x.length) === 3 && f3.toString('latin1').includes('/Count 3'), 'long invoice gets more pages');
    // sharing
    await page.evaluate(() => { navigator.canShare = () => true; navigator.share = async d => { window.shared = d.files[0].name; }; });
    await tap('hr'); await page.click('#popBill'); await page.click('#bShare'); await page.waitForTimeout(100); ok(await page.evaluate(() => window.shared) === 'Invoice INV-0001.pdf', 'Share sends the file');
    await page.evaluate(() => { window.FareFlowAndroid = {}; });
    await tap('hr'); await page.click('#popBill'); await page.waitForSelector('#bText, #bSave'); ok(await page.isVisible('#bText') && !(await page.$('#bSave')), 'first Android app version offers a text message instead');
    await ctx.close(); }

  // 20. entries for a past date belong to that day everywhere
  { const loc = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const back = n => { const d = new Date(); d.setDate(d.getDate() - n); return loc(d); }, D = back(2), now = Date.now();
    const { ctx, page } = await device(false, { seen: { random: 1 }, routes: [{ id: 'r1', name: 'Malé × T 1' }], online: { id: 'on', date: back(0), start: now - 2 * 3600000 },
      entries: [{ id: 'live', type: 'income', app: 'avas', amount: 100, date: back(0), shift: 'on', ts: now - 60000 }] });
    const add = async () => { await page.click('.tabs [data-v=add]'); await page.waitForTimeout(200); };
    await add(); ok(await page.isHidden('#dateHint'), 'no hint for today');
    await page.fill('#date', D); await page.fill('#amount', '70'); await page.fill('#bonus', '10');
    ok((await page.textContent('#dateHint')).includes('Counts toward'), 'hint names the past day'); await shot(page, 'past-date');
    await page.click('#saveBtn'); await page.waitForTimeout(300);
    ok((await page.textContent('#toast')).includes(' to ') && (await page.textContent('#incTotal')) === '80.00', 'saved to the past day and the dashboard opens on it');
    await add(); await page.click('#typeSeg [data-t=expense]'); await page.fill('#date', D); await page.fill('#amount', '30'); await page.click('#saveBtn'); await page.waitForTimeout(300);
    await add(); await page.click('#tripSeg [data-k=hourly]'); await page.fill('#date', D); await page.fill('#rate', '100'); await page.fill('#start', '14:00'); await page.fill('#end', '16:00'); await page.click('#saveBtn'); await page.waitForTimeout(300);
    ok(await page.evaluate(D => { const es = FF.S.entries.filter(e => e.id !== 'live'); return es.length === 4 && es.every(e => e.date === D && !e.shift); }, D), 'all types keep the picked date and stay out of the current shift');
    ok((await page.textContent('#incTotal')) === '280.00' && (await page.textContent('#tripTotal')) === '2', 'income, trips and expenses add up on that day');
    await page.click('.tabs [data-v=history]'); await page.waitForTimeout(200);
    const id = await page.evaluate(() => FF.S.entries.find(e => e.amount === 70).id), hid = await page.evaluate(() => FF.S.entries.find(e => e.rate).id);
    ok((await page.textContent(`.hRow[data-id="${id}"] .t`)) === '' && (await page.textContent(`.hRow[data-id="${hid}"] .t`)).includes('2:00') && (await page.textContent('.hRow[data-id=live] .t')) !== '', "today's clock time is not shown on a past ride; an hourly trip shows its start");
    await page.click(`.hRow[data-id="${id}"]`); await page.waitForTimeout(150);
    ok((await page.textContent('#pop')).includes('Added on'), 'bubble says when it was added'); await page.click('#popEdit'); await page.waitForTimeout(200);
    await page.click('#cancelEdit');
    const rep = async k => { await page.click('.tabs [data-v=calendar]'); await page.waitForTimeout(150); for (const b of ['#calPrev', '#calNext', '#calNext']) if (!(await page.$(`#calGrid [data-day="${k}"]`))) await page.click(b); await page.click(`#calGrid [data-day="${k}"]`); await page.click('#popMore'); await page.waitForTimeout(150); const t = await page.textContent('#rContent'); await page.click('#rClose'); return t; };
    const past = await rep(D), live = await rep(back(0));
    ok(past.includes('280.00') && past.includes('2:00 PM – 2:00 PM'), 'past day report has the money, and first and last fare come from known times');
    ok(live.includes('100.00') && !live.includes('280.00'), "today's report is untouched");
    ok(await page.evaluate(() => { document.querySelector('.tabs [data-v=home]').click(); document.querySelector('#periodSeg [data-p=month]').click(); const t = document.querySelector('#bento').textContent; return /(49\.\d\d|50\.00)per hour/.test(t) || (new Date().getDate() < 3); }), 'per hour uses only days with online time');
    // moving a live entry to another day takes it out of the shift
    await page.click('.tabs [data-v=history]'); await page.waitForTimeout(200); await page.click('.hRow[data-id=live]'); await page.click('#popEdit'); await page.waitForTimeout(200);
    await page.fill('#date', D); await page.click('#saveBtn'); await page.waitForTimeout(300);
    ok(await page.evaluate(D => { const e = FF.S.entries.find(x => x.id === 'live'); return e.date === D && !e.shift; }, D), 'changing the date moves an entry out of the shift');
    await ctx.close(); }
  // 21. after midnight in a shift still belongs to the shift's day
  { const t = new Date(2026, 11, 26, 1, 20).getTime();
    const { ctx, page } = await device(false, { seen: { random: 1 }, shifts: [{ id: 's', date: '2026-12-25', start: t - 3e7, end: t + 1e7 }], entries: [{ id: 'n', type: 'income', app: 'avas', amount: 90, date: '2026-12-25', shift: 's', ts: t }] });
    await page.click('.tabs [data-v=history]'); await page.waitForTimeout(200);
    ok((await page.textContent('.hRow[data-id=n] .t')).includes('1:20') && (await page.textContent('.hHead')).includes('25 Dec'), 'a 1:20 AM fare keeps its time under the shift day');
    await ctx.close(); }

  // 22. trips from the Android app's Start and End buttons
  await require('./trips.js')({ device, srv, ok, shot, live, addIncome, OUT });

  // 27. total bonus on the dashboard
  await require('./bonus.js')({ device, ok, shot });

  // 23-26. productivity
  await require('./productivity.js')({ device, ok, shot });

  // 28-31. breaks and the end of a shift
  await require('./breaks.js')({ device, srv, ok, shot });

  // dark theme screenshot of gate
  const D = await device(true); await D.page.evaluate(() => { document.documentElement.dataset.theme = 'night'; }); await D.page.click('#gateSeg button[data-m=register]'); await shot(D.page, 'gate-register-night');

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  await browser.close(); web.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
