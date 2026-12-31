// お会計のテンキー: 「ちょうど」や金額ボタンのあとに打った数字は、ボタンの金額に足される
// (ボタンの金額のうしろに数字がつながらない)。内訳の表示、⌫(数字→ボタンの順に戻す)、クリア。
import { runTest, startServer, launchBrowser, watchErrors, IPAD } from '../lib/harness.mjs';

await runTest('tender-keypad', async (t) => {
  const server = startServer();
  const browser = await launchBrowser();
  const page = await (await browser.newContext(IPAD)).newPage();
  watchErrors(t, page);
  await page.goto(`${server.base}/#products`);
  await page.evaluate(() => window.ProductDB.add({ code: 'P-1', name: '新刊', price: 1530, stock: 99 }));
  await page.goto(`${server.base}/#sales`);
  await page.waitForSelector('.product-tile');
  await page.locator('.product-tile').tap();
  await page.locator('#sale-submit-button').tap();

  const received = () => page.locator('#checkout-received').innerText();
  const breakdown = async () => (await page.locator('#checkout-received-breakdown').isVisible()) ? page.locator('#checkout-received-breakdown').innerText() : '';
  const key = async (...keys) => { for (const k of keys) await page.locator(`.tender-key[data-key="${k}"]`).tap(); };
  const plus = (n) => page.locator(`[data-tender="add"][data-amount="${n}"]`).tap();
  const change = async () => [await page.locator('#checkout-change-label').innerText(), await page.locator('#checkout-change').innerText()];

  // bills by button, coins by keypad
  await plus(1000);
  await key('5', '3', '0');
  t.eq('+¥1,000 then 530 → ¥1,530', await received(), '￥1,530');
  t.eq('breakdown shown', await breakdown(), '￥1,000 + 530');
  t.eq('exact → お釣り ¥0, confirm enabled', [await change(), await page.locator('#checkout-confirm').isEnabled()], [['お釣り', '￥0'], true]);

  // the order does not matter
  await page.locator('[data-tender="clear"]').tap();
  await key('5', '3', '0');
  t.eq('typed only: no breakdown', [await received(), await breakdown()], ['￥530', '']);
  await plus(1000);
  t.eq('530 then +¥1,000 → ¥1,530', await received(), '￥1,530');

  // ⌫ takes back digits first, then the last button
  await key('back');
  t.eq('⌫ removes the last typed digit', [await received(), await breakdown()], ['￥1,053', '￥1,000 + 53']);
  await key('back', 'back');
  t.eq('⌫ until no digits are left', [await received(), await breakdown()], ['￥1,000', '']);
  await plus(5000);
  await key('back');
  t.eq('⌫ with no digits takes back the last button', await received(), '￥1,000');

  // ちょうど then a digit: added to the total, not appended (used to become ¥15,302)
  await page.locator('[data-tender="exact"]').tap();
  t.eq('ちょうど resets to the total', [await received(), await breakdown()], ['￥1,530', '']);
  await key('2');
  t.eq('ちょうど then 2 → ¥1,532 (not ¥15,302)', [await received(), await change()], ['￥1,532', ['お釣り', '￥2']]);

  // hardware keyboard behaves the same
  await page.locator('[data-tender="clear"]').tap();
  t.eq('クリア → ¥0', await received(), '￥0');
  await plus(1000);
  await page.keyboard.type('600');
  t.eq('keyboard digits are added too', await received(), '￥1,600');
  await page.keyboard.press('Backspace');
  t.eq('keyboard Backspace removes a digit', await received(), '￥1,060');
  await plus(1000);
  t.eq('+¥1,000 more → ¥2,060', [await received(), await breakdown()], ['￥2,060', '￥2,000 + 60']);
  await page.keyboard.press('Enter');
  await page.locator('[data-step="done"]').waitFor({ state: 'visible' });
  t.eq('done: change', await page.locator('#checkout-done-change').innerText(), '￥530');
  const payment = await page.evaluate(async () => (await window.SalesDB.getAll())[0].payment);
  t.eq('saved payment', payment, { method: 'cash', received: 2060, change: 530 });

  await browser.close();
  server.close();
});
