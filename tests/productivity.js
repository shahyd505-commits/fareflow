// Productivity on the dashboard: online time compared with the time spent on trips.
module.exports = async ({ device, ok, shot }) => {
  const DAY = 864e5, mid = new Date(new Date().setHours(0, 0, 0, 0));
  const pad = n => String(n).padStart(2, '0'), iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const day = n => { const d = new Date(mid); d.setDate(d.getDate() - n); return d; };
  const at = (n, h, m = 0) => { const d = day(n); d.setHours(h, m); return +d; }; // h may pass 24: the next morning
  const fare = (id, n, s, e, x = {}) => ({ id, type: 'income', app: 'avas', amount: 50, date: iso(day(n)), ts: e || at(n, 20), ...(e ? { trip: { id: 't' + id, s, e } } : {}), ...x });
  const text = (page, sel) => page.$eval(sel, el => el.innerText.replace(/\s+/g, ' '));
  const back = async (page, n) => { for (let i = 0; i < n; i++) await page.click('#prevP'); await page.waitForTimeout(150); };
  const base = { seen: { random: 1 } };

  // 23. one night shift, 6 PM to 2 AM: two trips at once, an hourly trip after midnight, a logged trip without a fare
  { const { ctx, page } = await device(false, { ...base, shifts: [{ id: 's', date: iso(day(1)), start: at(1, 18), end: at(1, 26) }],
      entries: [fare('a', 1, at(1, 18, 30), at(1, 19, 30)), fare('b', 1, at(1, 19), at(1, 20)),
        // hourly trip 00:30 to 01:30, typed in days later
        { id: 'h', type: 'income', app: 'hourly', amount: 100, rate: 100, mins: 60, start: '00:30', end: '01:30', date: iso(day(1)), ts: at(-3, 12) },
        { id: 'bo', type: 'income', app: 'avas', bonus: true, amount: 500, date: iso(day(1)), ts: at(1, 20) }],
      trips: [{ id: 'w', s: at(1, 21), e: at(1, 21, 30) }] });
    ok(await page.isHidden('#prodSect'), 'no productivity card on a day without online time');
    await back(page, 1);
    // busy 18:30-20:00, 21:00-21:30, 00:30-01:30 = 3h of 8h
    const card = await text(page, '#prodCard');
    ok(card.includes('38%') && card.includes('On trips 3h 00m') && card.includes('No passenger 5h 00m'), 'overlapping trips share minutes, hourly and unpriced trips count: ' + card);
    ok((await page.$$('#prodCard .strip i')).length === 3 && !card.includes('real figure'), 'shift strip shows three busy stretches');
    await page.click('#prodCard [data-tip=prod]'); await page.waitForTimeout(200);
    const pop = await text(page, '.pop, #pop');
    // fares 200 over 2h30 with a fare = 80, bonus left out; waits 1h and 3h
    ok(['Average wait 2h 00m', 'Longest wait 3h 00m', 'Fares per trip hour 80.00', 'Income per online hour 87.50'].every(x => pop.includes(x)), 'bubble: waits and fares per trip hour: ' + pop);
    await shot(page, 'prod-day');
    await ctx.close(); }

  // 24. fares without times
  { const shifts = [1, 2, 3].map(n => ({ id: 's' + n, date: iso(day(n)), start: at(n, 18), end: at(n, 22) }));
    const { ctx, page } = await device(false, { ...base, shifts, entries: [
      fare('a', 1, at(1, 18), at(1, 20)), fare('a2', 1, at(1, 20), at(1, 21)), fare('a3', 1), // one of three has no times
      fare('b', 2, at(2, 18), at(2, 19)), fare('b2', 2), fare('b3', 2), // too few times
      fare('c', 3)] });
    await back(page, 1); let c = await text(page, '#prodCard');
    ok(c.includes('75%') && c.includes('1 trip has no Start and End time'), 'a missing trip time is pointed out');
    await page.click('#prodCard [data-tip=prod]'); await page.waitForTimeout(200);
    ok(!(await text(page, '.pop, #pop')).includes('wait'), 'no waits when a trip has no time');
    await back(page, 1); c = await text(page, '#prodCard');
    ok(c.includes('Only 1 of 3 trips') && !c.includes('%'), 'too few trip times: no percentage: ' + c);
    await back(page, 1); ok(await page.isHidden('#prodSect'), 'card stays away when no trip was timed and there are no Start and End buttons');
    await ctx.close(); }

  // 25. month: hours of the day, across midnight; only measured days count
  { const m = new Date(mid.getFullYear(), mid.getMonth() - 1, 1), n0 = Math.round((mid - m) / DAY); // 1st of last month
    const shifts = [], entries = [];
    for (let i = 0; i < 12; i++) { const n = n0 - i; shifts.push({ id: 's' + i, date: iso(day(n)), start: at(n, 16), end: at(n, 29) });
      if (i === 11) { entries.push(fare('x', n), fare('y', n)); continue; }
      for (let h = 16; h < 29; h++) { const len = h < 18 ? 20 : h < 23 ? 50 : h < 26 ? 35 : 10; entries.push(fare(i + '-' + h, n, at(n, h, 5), at(n, h, 5 + len), { amount: 30 + len })); } }
    const { ctx, page } = await device(false, { ...base, shifts, entries });
    await page.click('#periodSeg [data-p=month]'); await back(page, 1);
    // 40 + 250 + 105 + 30 = 425 of 780 minutes
    const c = await text(page, '#prodCard');
    ok(c.includes('54%') && c.includes('1 day without enough trip times left out'), 'month measures only days with trip times: ' + c);
    const hours = await page.$$eval('#prodCard .hc', a => a.map(x => +x.dataset.arg));
    ok(hours.length === 13 && hours[0] === 16 && hours[12] === 4, 'hours run in the order they are driven: ' + hours);
    await page.click('#prodCard .hc[data-arg="19"]'); await page.waitForTimeout(200);
    ok(/7 PM – 8 PM 83% Online 11h 00m On trips 9h 10m/.test(await text(page, '.pop, #pop')), 'tapping an hour shows its numbers');
    await page.locator('#prodCard').scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await shot(page, 'prod-month');
    await page.click('#prodCard .prodTop'); await page.waitForTimeout(200);
    const pop = await text(page, '.pop, #pop'); ok(pop.includes('Busiest hour 6 PM – 7 PM 83%') && pop.includes('17%'), 'busiest and quietest hour');
    await shot(page, 'prod-month-bubble');
    await page.click('.tabs [data-v=calendar]'); await page.click('#calPrev'); await page.click('#calTotals'); await page.waitForTimeout(200);
    ok((await text(page, '#rContent')).includes('Online time on trips 54%'), 'month report has productivity');
    await ctx.close(); }

  // 25b. which trips the note means: saved without picking the logged trip, driven while offline, never timed
  { const { ctx, page } = await device(false, { ...base, shifts: [{ id: 's', date: iso(day(1)), start: at(1, 18), end: at(1, 22) }],
      entries: [fare('a', 1, at(1, 18), at(1, 19)), fare('off', 1, at(1, 15), at(1, 16)), fare('typed', 1)],
      trips: [{ id: 'w', s: at(1, 20), e: at(1, 21) }] });
    await back(page, 1); let c = await text(page, '#prodCard');
    ok(c.includes('50%') && !c.includes('real figure') && c.includes('1 fare is not matched') && c.includes('1 trip driven while offline'), 'a fare whose logged trip was not picked is not called untimed: ' + c);
    await page.click('#prodCard .loose summary'); c = await text(page, '#prodCard');
    ok((await page.$$('#prodCard [data-fix]')).length === 2 && c.includes('Pick its logged trip') && c.includes('Driven while offline'), 'the note lists those fares and why: ' + c);
    await page.click('[data-fix=typed]'); await page.waitForTimeout(200);
    ok(await page.inputValue('#editId') === 'typed' && await page.isVisible('.tripRow'), 'tapping one opens it with the logged trips');
    await page.click('.tripRow'); await page.click('#saveBtn'); await page.waitForTimeout(300); c = await text(page, '#prodCard');
    ok(c.includes('50%') && !c.includes('not matched') && await page.evaluate(() => !FF.S.trips.length && FF.S.entries.find(e => e.id === 'typed').trip.id === 'w'), 'picking the logged trip settles it');
    await ctx.close(); }

  // 26. a fare from a logged trip that just ended, while offline: the shift starts with the trip
  { const e = Date.now() - 60e3, s = e - 9 * 60e3;
    if (iso(new Date(s)) === iso(new Date())) {
      const { ctx, page } = await device(false, { ...base, trips: [{ id: 'q', s, e }] });
      await page.click('.tabs [data-v=add]'); await page.click('.tripRow'); await page.fill('#amount', '60'); await page.click('#saveBtn'); await page.waitForTimeout(300);
      ok(await page.evaluate(s => FF.S.online.start === s, s), 'auto-online starts when the trip started');
      const c = await text(page, '#prodCard'); ok(/9\d%/.test(c), 'the running shift is measured: ' + c);
      await ctx.close();
    } }
};
