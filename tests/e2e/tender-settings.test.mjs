// お預かりボタンの金額設定(設定画面): 金額を1つずつ「＋ 追加」(数字キーボードだけで入力できる)、
// × で削除、全角数字・￥・まとめて貼り付けの正規化、重複・不正値・上限(8個)のエラー、残り1つは消せない、
// 会計画面への反映、再読み込み後も残る、初期値に戻す、タブ切り替え直後の入力が消えない。
import { runTest, startServer, launchBrowser, watchErrors, IPAD, PHONE } from '../lib/harness.mjs';

await runTest('tender-settings', async (t) => {
  const server = startServer();
  const browser = await launchBrowser();
  const page = await (await browser.newContext(IPAD)).newPage();
  watchErrors(t, page);
  await page.goto(`${server.base}/#products`);
  await page.evaluate(() => window.ProductDB.add({ code: 'P-1', name: 'コーヒー', price: 350, stock: 99 }));
  await page.goto(`${server.base}/#sales`);
  await page.waitForSelector('.product-tile');
  const quick = () => page.locator('#tender-quick .tender-btn').allInnerTexts();
  const change = async () => [await page.locator('#checkout-change-label').innerText(), await page.locator('#checkout-change').innerText()];
  // 設定画面の金額ボタン一覧(× を除いた表示)
  const chips = () => page.evaluate(() => [...document.querySelectorAll('#tender-amounts-preview .tender-chip')].map((c) => c.firstChild.textContent));
  const message = () => page.locator('#tender-settings-message').innerText();
  const add = async (value) => {
    await page.fill('#tender-amounts-input', value);
    await page.locator('#tender-amounts-add').tap();
  };
  const remove = (amount) => page.locator(`[data-tender-remove="${amount}"]`).tap();

  await page.locator('.product-tile').tap();
  await page.locator('#sale-submit-button').tap();
  t.eq('default buttons', await quick(), ['ちょうど', '+￥1,000', '+￥5,000', '+￥10,000']);
  await page.locator('[data-checkout="back"]').tap();

  // Typing right after tapping the tab must survive the hashchange that arrives a moment later
  // (it used to re-run the screen's setup and wipe the field).
  const kept = await page.evaluate(async () => {
    document.querySelector('.tab-nav__btn[data-view="settings"]').click();
    const input = document.getElementById('tender-amounts-input');
    input.value = '777';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 100)); // let the hashchange event fire
    return input.value;
  });
  t.eq('typing right after switching tabs is not wiped', kept, '777');
  await page.fill('#tender-amounts-input', '');
  t.eq('settings shows the defaults', await chips(), ['ちょうど', '+￥1,000', '+￥5,000', '+￥10,000']);
  t.eq('input uses the number keyboard', await page.getAttribute('#tender-amounts-input', 'inputmode'), 'numeric');

  // ===== 追加 =====
  await add('500');
  t.eq('add 500 (sorted)', await chips(), ['ちょうど', '+￥500', '+￥1,000', '+￥5,000', '+￥10,000']);
  t.eq('add message', await message(), '+￥500 を追加しました。次の会計から使えます。');
  t.eq('input is cleared after adding', await page.inputValue('#tender-amounts-input'), '');
  await page.fill('#tender-amounts-input', '300');
  await page.press('#tender-amounts-input', 'Enter');
  t.eq('Enter also adds', await chips(), ['ちょうど', '+￥300', '+￥500', '+￥1,000', '+￥5,000', '+￥10,000']);
  await add('５００');
  t.eq('duplicate (full-width digits) → error', await message(), '+￥500 はすでにあります。');
  t.eq('duplicate is an error message', await page.evaluate(() => document.getElementById('tender-settings-message').classList.contains('is-error')), true);
  t.eq('the typed value stays after an error', await page.inputValue('#tender-amounts-input'), '５００');
  await add('abc');
  t.eq('not a number → error', await message(), '1〜1,000,000 の金額を入力してください(例: 500)。');
  await add('1000001');
  t.eq('over 1,000,000 → error', await message(), '1〜1,000,000 の金額を入力してください(例: 500)。');
  await add('１０００、700 ￥800');
  t.eq('pasted list: only the new ones are added', await chips(), ['ちょうど', '+￥300', '+￥500', '+￥700', '+￥800', '+￥1,000', '+￥5,000', '+￥10,000']);
  t.eq('pasted list message', await message(), '+￥700・+￥800 を追加しました。次の会計から使えます。');

  // ===== 上限 8 個 =====
  await add('100');
  t.eq('8th amount is accepted', (await chips()).length, 9);
  await add('200');
  t.eq('9th amount → error', await message(), '金額ボタンは最大8個です。× で削除してから追加してください。');
  t.eq('nothing added beyond 8', (await chips()).length, 9);

  // ===== 削除 =====
  for (const n of [100, 700, 800, 1000, 5000, 10000]) await remove(n);
  t.eq('removed with ×', await chips(), ['ちょうど', '+￥300', '+￥500']);
  t.eq('remove message', await message(), '+￥10,000 を削除しました。');

  await page.locator('.tab-nav__btn[data-view="sales"]').tap();
  await page.locator('#sale-submit-button').tap();
  t.eq('checkout uses the new buttons', await quick(), ['ちょうど', '+￥300', '+￥500']);
  await page.locator('[data-tender="add"][data-amount="300"]').tap();
  t.eq('300 for 350 → 不足 50', await change(), ['不足', '￥50']);
  await page.locator('[data-tender="add"][data-amount="500"]').tap();
  t.eq('+500 → お釣り 450', await change(), ['お釣り', '￥450']);
  await page.locator('[data-checkout="back"]').tap();

  await page.reload();
  await page.waitForSelector('.product-tile');
  await page.locator('.product-tile').tap();
  await page.locator('#sale-submit-button').tap();
  t.eq('kept after reload', await quick(), ['ちょうど', '+￥300', '+￥500']);
  await page.locator('[data-checkout="back"]').tap();

  // ===== 残り1つは消せない =====
  await page.locator('.tab-nav__btn[data-view="settings"]').tap();
  await remove(300);
  t.eq('last amount has no ×', await page.locator('[data-tender-remove]').count(), 0);
  t.eq('one amount remains', await chips(), ['ちょうど', '+￥500']);

  // ===== 初期値に戻す =====
  await page.locator('#tender-amounts-reset').tap();
  t.eq('reset to defaults', await chips(), ['ちょうど', '+￥1,000', '+￥5,000', '+￥10,000']);
  t.eq('reset message', await message(), '初期値に戻しました。');

  // ===== スマホ: 追加欄と × が画面に収まり、押しやすい大きさ =====
  const phone = await (await browser.newContext(PHONE)).newPage();
  watchErrors(t, phone, 'phone');
  await phone.goto(`${server.base}/#settings`);
  await phone.waitForSelector('[data-tender-remove]');
  const box = await phone.evaluate(() => {
    const r = (el) => el.getBoundingClientRect();
    const remove = r(document.querySelector('[data-tender-remove]'));
    const add = r(document.getElementById('tender-amounts-add'));
    return { removeSize: [remove.width, remove.height], addRight: add.right, width: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth };
  });
  t.ok('phone: × is at least 36px', box.removeSize.every((v) => v >= 36), box.removeSize);
  t.ok('phone: add button fits the screen', box.addRight <= box.width, box);
  t.eq('phone: no horizontal scroll', box.overflow, 0);

  await browser.close();
  server.close();
});
