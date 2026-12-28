// Total bonus on the dashboard: every bonus in the chosen period, whatever kind of trip it came with.
module.exports = async ({ device, ok, shot }) => {
  const pad = n => String(n).padStart(2, '0'), iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const now = new Date(), y = now.getFullYear(), m = now.getMonth(), T = iso(now), L = iso(new Date(y, m - 1, 10)), L2 = iso(new Date(y, m - 1, 11));
  const inc = (id, date, amount, x = {}) => ({ id, type: 'income', app: 'avas', amount, date, ts: Date.now(), ...x });
  const tile = page => page.$eval('#bento [data-tip=bonus]', el => el.innerText.replace(/\s+/g, ' '));

  const { ctx, page } = await device(false, { seen: { random: 1 }, entries: [
    inc('a', T, 160), inc('b', T, 25, { bonus: true }), inc('c', T, 15, { bonus: true, app: 'nala', preorder: true }),
    inc('d', L, 300), inc('e', L, 50, { bonus: true, app: 'hourly' }), inc('f', L2, 50, { bonus: true })] });
  let t = await tile(page);
  ok(t.includes('40.00') && t.includes('2 bonuses') && t.includes('20% of income'), 'day: total bonus adds regular and pre-order bonuses: ' + t);
  await page.click('#bento [data-tip=bonus]'); await page.waitForTimeout(200);
  const pop = (await page.innerText('#pop')).replace(/\s+/g, ' ');
  ok(['Total bonus', 'MVR 40.00', 'Biggest 25.00', 'Share of income 20%'].every(x => pop.includes(x)), 'bubble: bonuses by app, biggest, share: ' + pop);
  await shot(page, 'bonus-tile');
  await page.keyboard.press('Escape'); await page.mouse.click(5, 80);
  await page.click('#prevP'); await page.waitForTimeout(150);
  t = await tile(page);
  if (iso(new Date(y, m, now.getDate() - 1)) !== L && iso(new Date(y, m, now.getDate() - 1)) !== L2) ok(t.includes('0.00') && !t.includes('income'), 'a day without a bonus shows 0.00: ' + t);
  await page.click('#nextP'); await page.click('#periodSeg [data-p=month]'); await page.click('#prevP'); await page.waitForTimeout(150);
  t = await tile(page);
  ok(t.includes('100.00') && t.includes('2 bonuses') && t.includes('25% of income'), 'month: adds bonuses across days, hourly ones included: ' + t);
  // Top routes: bonuses by name, never as trips without a route
  const flat = async sel => (await page.innerText(sel)).replace(/\s+/g, ' ');
  await page.click('#periodSeg [data-p=day]'); await page.waitForTimeout(150);
  t = await flat('#perRoute');
  ok(t.includes('No route chosen 1 trip · 160.00') && t.includes('Bonuses 2 bonuses · 40.00') && !t.includes('0 trip'), 'top routes name the bonuses, and a real trip without a route keeps its line: ' + t);
  await shot(page, 'bonus-day'); await page.locator('#perRoute').scrollIntoViewIfNeeded(); await page.waitForTimeout(200); await shot(page, 'bonus-routes');
  await page.click('#perRoute [data-tip=bonus]'); await page.waitForTimeout(200);
  ok((await flat('#pop')).includes('Total bonus'), 'tapping it shows the bonus details'); await page.keyboard.press('Escape');
  await page.click('.tabs [data-v=calendar]'); await page.click(`#calGrid [data-day="${T}"]`); await page.click('#popMore'); await page.waitForTimeout(200);
  t = await flat('#rContent'); ok(t.includes('Bonuses 40.00 2 bonuses') && !t.includes('avg Infinity'), 'day report too'); await page.click('#rClose');
  await page.click('#calPrev'); await page.click('#calTotals'); await page.waitForTimeout(200);
  t = await flat('#rContent'); ok(t.includes('Bonuses 100.00 2 bonuses'), 'month report too');
  await ctx.close();
};
