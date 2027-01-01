// Breaks during a shift, and the question before a shift ends. Run by test.js.
module.exports = async ({ device, srv, ok, shot }) => {
  const M = 60000, now = Date.now(), pad = n => String(n).padStart(2, '0');
  const iso = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const text = (page, sel) => page.$eval(sel, el => el.innerText.replace(/\s+/g, ' ').trim());
  const start = now - 240 * M, date = iso(start);
  const trip = (id, a, b, amount) => ({ id, type: 'income', app: 'avas', amount, date, shift: 'on', ts: now - b * M, trip: { id: 't' + id, s: now - a * M, e: now - b * M } });
  // 4 hours online: trips 220-190 and 60-30 minutes ago
  const seed = (breaks = []) => ({ seen: { random: 1 }, online: { id: 'on', date, start, breaks }, entries: [trip('a', 220, 190, 100), trip('b', 60, 30, 80)] });

  // 28. take a break and resume
  { const { ctx, page } = await device(false, seed());
    ok((await text(page, '#shiftBtn')) === 'Online · 4h 00m', 'online time before a break');
    await page.click('#shiftBtn'); await page.waitForTimeout(300);
    ok((await text(page, '#remind')).includes('Take a break') && await page.evaluate(() => !!FF.S.online), 'tapping Online opens the choices and ends nothing');
    await shot(page, 'break-menu');
    await page.click('#breakGo'); await page.waitForTimeout(200);
    ok((await text(page, '#shiftBtn')) === 'Break · 0m' && await page.isHidden('#remind'), 'break is running');
    await page.evaluate(m => { FF.S.online.breaks[0].s -= 25 * m; FF.save(); FF.refresh(); }, M);
    ok((await text(page, '#shiftBtn')) === 'Break · 25m' && (await text(page, '#shiftInfo')).includes('3h 35m online'), 'online time stands still during the break');
    await page.reload(); await page.waitForTimeout(700);
    ok((await text(page, '#shiftBtn')) === 'Break · 25m' && await page.isHidden('#remind'), 'the break survives closing the app');
    await page.click('#shiftBtn'); await page.waitForTimeout(300); await shot(page, 'break-on');
    await page.click('#breakEnd'); await page.waitForTimeout(200);
    ok((await text(page, '#shiftBtn')) === 'Online · 3h 35m' && await page.evaluate(() => !!FF.S.online.breaks[0].e), 'resumed, with the break left out');
    await page.click('#shiftBtn'); await page.click('#breakGo'); await page.click('#shiftBtn'); await page.click('#breakEnd'); await page.waitForTimeout(100);
    ok(await page.evaluate(() => FF.S.online.breaks.length === 1), 'a break of a few seconds is not kept');
    await ctx.close(); }

  // 29. ending asks first, also from a break; the figures leave breaks out
  { const { ctx, page } = await device(false, seed([{ s: now - 150 * M, e: now - 90 * M }, { s: now - 20 * M }]));
    // 240 minutes less breaks of 60 and 20 = 160 online, 60 on trips; the wait between trips is 130 less 60
    await page.waitForTimeout(100); const card = await text(page, '#prodCard');
    ok(card.includes('38%') && card.includes('No passenger 1h 40m') && card.includes('Break 1h 20m'), 'productivity leaves breaks out: ' + card);
    ok((await text(page, '#bento')).includes('67.50 per hour'), 'income per hour leaves breaks out');
    await page.click('#prodCard [data-tip=prod]'); await page.waitForTimeout(200);
    ok((await text(page, '#pop')).includes('Average wait 1h 10m'), 'a break is not waiting time');
    await page.click('#shiftBtn'); await page.click('#shiftEnd'); await page.waitForTimeout(300);
    const q = await text(page, '#remind');
    ok(['End this shift?', 'Online time 2h 40m', 'Breaks 1h 20m 2×', 'Trips 2', 'MVR 180.00'].every(x => q.includes(x)), 'the question sums up the shift: ' + q);
    ok(await page.evaluate(() => !!FF.S.online), 'nothing ended yet'); await shot(page, 'break-end');
    await page.click('#remindLater');
    ok(await page.evaluate(() => !!FF.S.online && !FF.S.shifts.length) && (await text(page, '#shiftBtn')).startsWith('Break'), 'No keeps the shift and the break');
    await page.click('#shiftBtn'); await page.click('#shiftEnd'); await page.click('#shiftEndYes'); await page.waitForTimeout(200);
    ok(await page.evaluate(() => { const x = FF.S.shifts[0]; return !FF.S.online && x.breaks.length === 2 && x.breaks[1].e === x.end; }), 'Yes ends the shift and its running break');
    ok((await text(page, '#shiftBtn')) === 'Offline' && (await text(page, '#shiftInfo')).includes('2 breaks · 1h 20m 2h 40m online'), 'dashboard keeps the break total');
    await page.locator('#prodCard').scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await shot(page, 'break-strip');
    await page.click('.tabs [data-v=calendar]'); await page.click(`#calGrid [data-day="${date}"]`); await page.click('#popMore'); await page.waitForTimeout(200);
    ok(((await text(page, '#rContent')).match(/Break \d/g) || []).length === 2, 'day report lists each break');
    await ctx.close(); }

  // 30. a trip started with the Start button during a break ends the break
  { const { ctx, page } = await device(false, seed([{ s: now - 25 * M }]));
    await ctx.addInitScript(t => { window.FareFlowAndroid = { trips: () => JSON.stringify({ dev: 'd', trips: [t] }), tripsTaken() {} }; }, { id: 'new', s: now - 10 * M });
    await page.reload(); await page.waitForTimeout(500);
    ok(await page.evaluate(t => FF.S.online.breaks[0].e === t, now - 10 * M) && (await text(page, '#shiftBtn')).startsWith('Online'), 'break ended when the trip started');
    await ctx.close(); }

  // 30b. the floating buttons go away on a break, after a running trip, and come back
  { const { ctx, page } = await device(false, seed());
    await ctx.addInitScript(() => { const st = window.phone = { on: true, trips: [], calls: [] };
      const kept = sessionStorage.getItem('on'); if (kept) st.on = kept === '1';
      window.FareFlowAndroid = { trips: () => JSON.stringify({ dev: 'd', trips: st.trips }), tripsTaken(s) { st.trips = st.trips.filter(t => !JSON.parse(s).includes(t.id)); },
        tripTab: () => JSON.stringify({ on: st.on, place: true, over: true, note: true, size: 100, opacity: 100 }),
        setTripTab(on) { st.on = on; st.calls.push(on); sessionStorage.setItem('on', on ? '1' : '0'); } }; });
    await page.reload(); await page.waitForTimeout(500);
    const on = () => page.evaluate(() => phone.on), tap = async id => { await page.click('#shiftBtn'); await page.click(id); await page.waitForTimeout(100); };
    ok(await on(), 'floating buttons are on while online');
    await tap('#breakGo'); ok(!await on(), 'a break hides them');
    await page.click('.tabs [data-v=settings]'); ok((await text(page, '#sv-trip')) === 'Hidden on your break', 'Settings says why');
    await page.reload(); await page.waitForTimeout(500); ok(!await on(), 'they stay away after reopening the app');
    await tap('#breakEnd'); ok(await on(), 'Resume brings them back');
    await page.evaluate(() => { phone.trips = [{ id: 'r', s: Date.now() - 6e4 }]; FFTrips.fromPhone(); });
    await tap('#breakGo'); ok(await on(), 'a running trip keeps them');
    await page.evaluate(() => { Object.assign(phone.trips[0], { e: Date.now(), wait: true }); FFTrips.fromPhone(); }); ok(await on(), 'until its end place is known');
    await page.evaluate(() => { delete phone.trips[0].wait; FFTrips.fromPhone(); }); ok(!await on(), 'then they go');
    await page.click('#shiftBtn'); await page.click('#shiftEnd'); await page.click('#shiftEndYes'); ok(!await on(), 'ending the shift from a break leaves them away');
    await page.click('#shiftBtn'); ok(await on(), 'the next shift brings them back');
    await page.evaluate(() => { FareFlowAndroid.setTripTab(false); phone.calls = []; });
    await tap('#breakGo'); await tap('#breakEnd'); ok(!await on() && await page.evaluate(() => !phone.calls.length), 'buttons the driver switched off stay off');
    // the buttons follow the shift
    const end = async () => { await page.click('#shiftBtn'); await page.click('#shiftEnd'); await tap0('#shiftEndYes'); }, tap0 = async id => { await page.click(id); await page.waitForTimeout(100); };
    await end(); await tap0('#shiftBtn'); ok(await on(), 'a new shift shows the buttons, also when they were off during the last one');
    await page.evaluate(() => { phone.trips = [{ id: 'q', s: Date.now() - 6e4 }]; FFTrips.fromPhone(); });
    await page.click('#shiftBtn'); await page.click('#shiftEnd'); ok((await text(page, '#remindP')).includes('stay until your trip ends'), 'the question says a running trip keeps them');
    await tap0('#shiftEndYes'); ok(await on(), 'and it does');
    await page.evaluate(() => { phone.trips[0].e = Date.now(); FFTrips.fromPhone(); }); ok(!await on(), 'they go away after the shift');
    await page.click('.tabs [data-v=settings]'); ok((await text(page, '#sv-trip')) === 'Starts with your shift', 'Settings says when they come');
    await page.reload(); await page.waitForTimeout(300); await page.evaluate(() => { document.querySelector('#remind').hidden = true; });
    ok(!await on(), 'opening the app while offline leaves them away');
    await page.click('.tabs [data-v=settings]'); await page.evaluate(() => { document.querySelector('#fold-trip').open = true; });
    await tap0('#tripSwitch'); await page.waitForTimeout(200); ok((await text(page, '#sv-trip')) === 'Off', 'the driver can switch them off for good');
    await tap0('#shiftBtn'); ok(!await on(), 'then a new shift leaves them off');
    await tap0('#tripSwitch'); await page.waitForTimeout(200); ok(await on(), 'switched on during a shift they show at once');
    await end(); ok(!await on(), 'and the end of the shift hides them');
    await ctx.close(); }

  // 31. a break reaches the driver's other phone
  { const A = await device(true), B = await device(true), sign = async (p, form, x) => { for (const [k, v] of Object.entries({ mobile: '9990031', password: 'secret12', ...x })) await p.fill(`${form} [name=${k}]`, v); await p.click(`${form} button[type=submit]`); await p.waitForTimeout(800); };
    await A.page.click('#gateSeg button[data-m=register]'); await sign(A.page, '#registerForm', { full_name: 'Break Driver', vehicle_number: 'B-1' });
    await sign(B.page, '#loginForm'); await A.page.click('#shiftBtn');
    await A.page.click('#shiftBtn'); await A.page.click('#breakGo'); await A.page.waitForTimeout(1800);
    await B.page.evaluate(() => FFCloud.sync()); await B.page.waitForTimeout(200);
    ok((await text(B.page, '#shiftBtn')).startsWith('Break'), 'the other phone shows the break');
    await A.ctx.close(); await B.ctx.close(); }
};
