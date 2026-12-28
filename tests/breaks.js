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

  // 31. a break reaches the driver's other phone
  { const login = async () => { const d = await device(true); await d.page.fill('#loginForm [name=mobile]', '9876543'); await d.page.fill('#loginForm [name=password]', 'reset99'); await d.page.click('#loginForm button[type=submit]'); await d.page.waitForTimeout(800); return d; };
    const A = await login(), B = await login();
    if (await A.page.isVisible('#remindGo')) await A.page.click('#remindGo'); else if (!await A.page.evaluate(() => !!FF.S.online)) await A.page.click('#shiftBtn');
    await A.page.click('#shiftBtn'); await A.page.click('#breakGo'); await A.page.waitForTimeout(1800);
    await B.page.evaluate(() => FFCloud.sync()); await B.page.waitForTimeout(200);
    ok((await text(B.page, '#shiftBtn')).startsWith('Break'), 'the other phone shows the break');
    await A.ctx.close(); await B.ctx.close(); }
};
