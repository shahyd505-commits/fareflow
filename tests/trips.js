// Trips from the Android app's Start and End buttons, with a stand-in for the phone. Run by test.js.
const path = require('path');
module.exports = async ({ device, srv, ok, shot, live, addIncome, OUT }) => {
  const now = Date.now(), M = 60000, OLD = 1.7661e12;
  const seed = { online: { id: 'on', date: '2026-12-26', start: now - 300 * M }, shifts: [{ id: 'old', date: '2026-12-20', start: OLD, end: OLD + 540 * M }] };
  const at = (lat, lng, p) => ({ lat, lng, acc: 10, p });
  const trips = [
    { id: 't1', s: now - 60 * M, e: now - 41 * M, from: at(4.1755, 73.5093, 'Malé'), to: at(4.1889, 73.5275, 'T 1') },
    { id: 't2', s: OLD + 480 * M, e: OLD + 496 * M, from: at(4.2125, 73.54, 'PH 1'), to: at(4.19, 73.5272, 'T 1') },
    { id: 't3', s: now - 9 * M, from: at(4.1755, 73.5093, 'Malé') },
  ];
  const fakePhone = list => {
    const phone = window.phone = { list, add: '', tab: { on: false, place: false, over: false, note: true, size: 100, opacity: 100 }, look: {}, calls: [] };
    window.FareFlowAndroid = {
      shareFile() {},
      trips: () => JSON.stringify({ dev: 'd1', trips: phone.list }),
      tripsTaken: s => { phone.list = phone.list.filter(t => !JSON.parse(s).includes(t.id)); },
      setPlaces: s => { phone.places = JSON.parse(s); },
      setTripLook: s => { const x = JSON.parse(s); Object.assign(phone.look, x); for (const k of ['size', 'opacity']) if (k in x) phone.tab[k] = x[k]; },
      tripToAdd: () => { const a = phone.add; phone.add = ''; return a; },
      tripTab: () => JSON.stringify(phone.tab),
      setTripTab: on => { phone.tab.on = on; phone.calls.push(on); },
      appInfo() {},
    };
  };

  const { ctx, page } = await device(true);
  await ctx.addInitScript(fakePhone, trips);
  await page.reload(); await page.waitForTimeout(300);
  ok(await page.evaluate(() => phone.list.length === 3 && FF.S.trips.length === 0), 'trips stay on the phone until a driver signs in');
  await page.click('#gateSeg button[data-m=register]');
  for (const [k, v] of [['full_name', 'Trip Driver'], ['mobile', '9990001'], ['password', 'secret12'], ['vehicle_number', 'T-1']]) await page.fill(`#registerForm [name=${k}]`, v);
  await page.click('#registerForm button[type=submit]'); await page.waitForTimeout(1500);
  const uid = srv.db.users.find(u => u.email.includes('9990001')).id;
  const cloud = () => srv.db.trips.filter(r => r.user_id === uid && !r.deleted).map(r => r.id).sort().join();
  ok(await page.evaluate(() => FF.S.trips.length === 3 && phone.list.length === 1 && phone.list[0].id === 't3'), 'finished trips move into the app, the running one stays with the phone');
  ok(cloud() === 't1,t2,t3', 'trips reach the account, the running one too');
  ok(await page.evaluate(() => phone.places.some(p => p.p === 'PH 2')), 'the phone gets the list of places');
  await page.evaluate(s => { FF.S.online = s.online; FF.S.shifts = s.shifts; FF.save(); FF.refresh(); }, seed);

  const add = async () => { await page.click('.tabs [data-v=add]'); await page.waitForTimeout(200); };
  const save = async () => { await page.click('#saveBtn'); await page.waitForTimeout(300); };
  await add();
  ok((await page.$$('.tripRow')).length === 2 && (await page.textContent('.tripNow')).includes('from Malé'), 'fare form lists trips without a fare and the one under way');
  await page.evaluate(m => { phone.list.push({ id: 't4', s: phone.list[0].s + m }); FFTrips.fromPhone(); }, M);
  const both = await page.$$eval('.tripNow', l => l.map(p => p.textContent));
  ok(both.length === 2 && both[0].startsWith('Trip 1 since') && both[0].includes('from Malé') && both[1].startsWith('Trip 2 since'), 'two trips under way are both listed');
  await page.evaluate(() => { phone.list.pop(); FFTrips.fromPhone(); });
  await page.click('[data-trip=t1]');
  ok((await page.getAttribute('#routeChips .on', 'aria-label')) === 'Malé × T 1' && (await page.inputValue('#date')) === '2026-12-26', 'picking a trip selects its route and the day of its shift');
  await page.evaluate(() => { document.querySelector('main').scrollTop = 0; }); await shot(page, 'trip-pick');
  await page.fill('#amount', '75'); await save(); await page.waitForTimeout(1500);
  const e1 = await page.evaluate(() => FF.S.entries.find(e => e.trip?.id === 't1'));
  ok(e1 && e1.shift === 'on' && e1.trip.s === trips[0].s && e1.trip.to.p === 'T 1' && cloud() === 't2,t3', 'the fare keeps the times and places, and the trip leaves the list everywhere');

  // an old shift, with the wrong terminal guessed
  await add(); await page.click('[data-trip=t2]');
  ok((await page.inputValue('#date')) === '2026-12-20', 'an old trip counts toward its own shift');
  await page.click('#routeChips [aria-label="PH 1 × T 2"]'); await page.fill('#amount', '90'); await save();
  ok(await page.evaluate(() => { const e = FF.S.entries.find(e => e.trip?.id === 't2'), p = phone.places[0]; return e.shift === 'old' && e.trip.to.p === 'T 2' && FF.S.spots[0].p === 'T 2' && p.own && p.p === 'T 2'; }), 'a corrected place is remembered and told to the phone');

  await page.click('.tabs [data-v=history]'); await page.waitForTimeout(200); await page.click(`.hRow[data-id="${e1.id}"]`); await page.waitForTimeout(150);
  const pop = await page.textContent('#pop');
  ok(pop.includes('19m') && pop.includes('From') && !pop.includes('Added on') && (await page.getAttribute('#pop a', 'href')).includes('4.1755,73.5093'), 'the fare bubble shows time and places with a map link');
  await shot(page, 'trip-bubble');
  await page.click('#popEdit'); await page.waitForTimeout(200);
  ok(await page.isHidden('#tripPick'), 'no trip list on a fare that has its trip');
  await page.fill('#amount', '80'); await save();
  ok(await page.evaluate(() => FF.S.entries.some(e => e.trip?.id === 't1' && e.amount === 80)), 'editing keeps the trip');

  // "Add fare" on the phone, before the end location has arrived
  await page.evaluate(end => { Object.assign(phone.list[0], { e: end, wait: true }); phone.add = 't3'; FFTrips.fromPhone(); }, now - M); await page.waitForTimeout(200);
  ok(await page.isVisible('#view-add') && (await page.getAttribute('[data-trip=t3]', 'aria-pressed')) === 'true', 'Add fare opens the form on that trip');
  await page.click('#tripSeg [data-k=hourly]');
  ok(!!(await page.inputValue('#start')) && !!(await page.inputValue('#end')), 'an hourly trip gets its start and end time');
  await page.fill('#rate', '100'); await save();
  await page.evaluate(() => { phone.list[0] = { ...phone.list[0], wait: false, to: { lat: 4.236, lng: 73.546, acc: 9, p: 'PH 2' } }; FFTrips.fromPhone(); });
  ok(await page.evaluate(() => { const e = FF.S.entries.find(e => e.trip?.id === 't3'); return e.trip.to.p === 'PH 2' && e.rate === 100 && !phone.list.length && !FF.S.trips.length; }), 'a late end location still reaches the saved fare');

  // undo on the phone, removing in the app
  const give = list => page.evaluate(l => { phone.list = l; FFTrips.fromPhone(); return FF.S.trips.length; }, list);
  ok(await give([{ id: 'u1', s: now }]) === 1 && await give([]) === 0, 'an undone trip disappears');
  await give([{ id: 'x1', s: now - 15 * M, e: now }]); await add();
  ok((await page.textContent('.tripRow')).includes('No location'), 'a trip without a location is still listed');
  await page.click('[data-trip=x1]'); await page.click('#tripDel'); await page.click('#tripDel');
  ok(await page.evaluate(() => !FF.S.trips.length) && await page.isHidden('#tripPick'), 'a trip can be deleted');
  await page.waitForTimeout(1600); ok(cloud() === '', 'and leaves the account');

  // Settings
  const tab = change => page.evaluate(c => { Object.assign(phone.tab, c); FFTrips.fromPhone(); }, change);
  await page.click('.tabs [data-v=settings]'); await page.click('#fold-trip summary'); await page.click('#tripSwitch'); await page.waitForTimeout(300);
  ok(await page.isVisible('#tripAllow') && (await page.textContent('#sv-trip')) === 'Needs a permission', 'settings ask for location');
  await tab({ place: true });
  ok((await page.textContent('#tripCard')).includes('Allow restricted settings'), 'then for floating over other apps, with help');
  await page.locator('#fold-trip').screenshot({ path: path.join(OUT, 'trip-settings.png') });
  await tab({ over: true }); ok((await page.textContent('#sv-trip')) === 'On', 'and then it is on');
  await page.click('[data-size="125"]');
  await page.locator('#tabOpacity').fill('60');
  ok(await page.evaluate(() => phone.look.size === 125 && phone.look.opacity === 60 && document.querySelector('#tabMini').style.opacity === '0.6'), 'size and opacity reach the phone, and the picture shows them');
  await page.evaluate(() => document.querySelector('[data-theme-id=coral]').click());
  ok(await page.evaluate(() => phone.look.brand === '#8c2f39' && phone.look.accent === '#f6ad5f' && phone.look.size === 125), 'the buttons take the colours of the theme');
  await page.locator('#fold-trip').screenshot({ path: path.join(OUT, 'trip-look.png') });
  await page.evaluate(() => document.querySelector('[data-theme-id=lagoon]').click());

  // a database without the trips table: everything else still syncs
  const table = srv.db.trips, n = live(uid).length; srv.db.trips = undefined;
  await addIncome(page, 33); await page.waitForTimeout(1800); await page.click('.tabs [data-v=settings]');
  ok(live(uid).length === n + 1 && (await page.textContent('#syncLine')).includes('All changes saved'), 'sync works before the trips table exists');
  srv.db.trips = table;
  await page.click('#signOut'); await page.waitForTimeout(600);
  ok(await page.evaluate(() => phone.calls.at(-1) === false), 'signing out turns the buttons off');
  await ctx.close();

  const web = await device(false);
  await web.page.click('.tabs [data-v=settings]'); ok(await web.page.isHidden('#fold-trip'), 'no trip buttons card in a browser');
  await web.page.click('.tabs [data-v=add]'); ok(await web.page.isHidden('#tripPick'), 'no trip list without trips');
  await web.ctx.close();
};
