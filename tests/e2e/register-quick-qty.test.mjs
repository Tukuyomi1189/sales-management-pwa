// レジの数量変更を明細を開かずに行う: 商品ボタンの「－」で1つ減らす、長押し(マウスは右クリック)で数量を入力する。
// 長押しから指を離しても＋1されないこと、指が動いたら(スクロール)開かないこと、売上の編集で同じ商品が
// 複数行あるときの増減、並べ替え中は出ないことも確かめる。
import { runTest, startServer, launchBrowser, watchErrors, PHONE, IPAD_DESKTOP } from '../lib/harness.mjs';

await runTest('register-quick-qty', async (t) => {
  const server = startServer();
  const browser = await launchBrowser();

  async function setup(opts) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    watchErrors(t, page, `${opts.viewport.width}px`);
    page.on('dialog', (d) => { t.errors.push('unexpected dialog: ' + d.message()); d.accept(); });
    await page.goto(`${server.base}/#products`);
    await page.evaluate(async () => {
      const P = [['P-1', 'ブレンドコーヒー', 300], ['P-2', 'クッキー', 200], ['P-3', '新刊 A5本', 1000], ['P-4', 'ステッカー', 300]];
      for (const [code, name, price] of P) await window.ProductDB.add({ code, name, price, stock: 30, unit: '個' });
    });
    await page.goto(`${server.base}/#sales`);
    await page.waitForSelector('.product-tile');
    return { ctx, page };
  }

  const tile = (page, name) => page.locator('.product-tile', { hasText: name });
  const badge = async (page, name) => {
    const b = tile(page, name).locator('.product-tile__cart-badge');
    return (await b.count()) ? Number(await b.innerText()) : 0;
  };
  const cart = (page) => page.evaluate(() => [...document.querySelectorAll('.cart-row')].map((r) => [r.querySelector('.cart-row__name').textContent.trim(), Number(r.querySelector('.line-item-qty').value)]));
  const total = (page) => page.locator('#sale-total-display').innerText();
  const dialogOpen = (page) => page.evaluate(() => document.getElementById('qty-dialog').open);

  // タッチの長押し(CDP でタッチを押したまま待つ)。move を渡すと途中で指を動かす。
  async function touchHold(page, ctx, name, { ms = 700, move = 0 } = {}) {
    const box = await tile(page, name).boundingBox();
    const cdp = await ctx.newCDPSession(page);
    const pt = { x: box.x + 30, y: box.y + 20 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
    if (move) {
      await page.waitForTimeout(100);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: pt.x, y: pt.y + move }] });
    }
    await page.waitForTimeout(ms);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(200);
    await cdp.detach();
  }

  // ===== スマホ =====
  {
    const { ctx, page } = await setup(PHONE);

    // ---- 「－」で1つ減らす ----
    t.eq('no − on a button that is not in the cart', await tile(page, 'ブレンド').locator('.product-tile__minus').count(), 0);
    for (let i = 0; i < 3; i++) await tile(page, 'ブレンド').tap();
    t.eq('3 taps → badge 3', await badge(page, 'ブレンド'), 3);
    t.eq('− appears once in the cart', await tile(page, 'ブレンド').locator('.product-tile__minus').count(), 1);
    const minusBox = await tile(page, 'ブレンド').locator('.product-tile__minus').evaluate((el) => ({ width: el.offsetWidth, height: el.offsetHeight }));
    t.ok('− is at least 40px (easy to hit)', minusBox.width >= 40 && minusBox.height >= 40, minusBox);
    await tile(page, 'ブレンド').locator('.product-tile__minus').tap();
    t.eq('− → badge 2', await badge(page, 'ブレンド'), 2);
    t.eq('− → cart row 2', await cart(page), [['ブレンドコーヒー', 2]]);
    t.eq('− → total', await total(page), '￥600');
    await tile(page, 'ブレンド').locator('.product-tile__minus').tap();
    await tile(page, 'ブレンド').locator('.product-tile__minus').tap();
    t.eq('down to 0 → removed from the cart', await cart(page), []);
    t.eq('down to 0 → no badge, no −', [await badge(page, 'ブレンド'), await tile(page, 'ブレンド').locator('.product-tile__minus').count()], [0, 0]);
    await tile(page, 'ブレンド').tap();
    t.eq('the − comes back after adding again', await tile(page, 'ブレンド').locator('.product-tile__minus').count(), 1);
    t.eq('a normal tap still adds 1', await cart(page), [['ブレンドコーヒー', 1]]);

    // ---- 長押しで数量を入力 ----
    await touchHold(page, ctx, 'クッキー');
    t.eq('long press opens the quantity dialog', await dialogOpen(page), true);
    t.eq('dialog shows the product', await page.locator('#qty-dialog-title').innerText(), 'クッキー');
    t.eq('dialog meta (price ・ stock)', await page.locator('#qty-dialog-meta').innerText(), '￥200 ・ 残り 30個');
    t.eq('not in the cart yet → starts at 1', await page.inputValue('#qty-dialog-input'), '1');
    t.eq('not in the cart → no 「カートから外す」', await page.isVisible('#qty-dialog-remove'), false);
    t.eq('lifting the finger does not add 1', await cart(page), [['ブレンドコーヒー', 1]]);
    await page.fill('#qty-dialog-input', '１２');
    t.eq('full-width digits are accepted', await page.inputValue('#qty-dialog-input'), '12');
    t.eq('subtotal follows the input', await page.locator('#qty-dialog-subtotal').innerText(), '￥2,400');
    await page.locator('#qty-dialog [data-qty-step="-1"]').tap();
    await page.locator('#qty-dialog [data-qty-step="-1"]').tap();
    t.eq('dialog − ×2 → 10', await page.inputValue('#qty-dialog-input'), '10');
    await page.locator('#qty-dialog button[type="submit"]').tap();
    t.eq('決定 → closed', await dialogOpen(page), false);
    t.eq('決定 → cart has 10 cookies', await cart(page), [['ブレンドコーヒー', 1], ['クッキー', 10]]);
    t.eq('決定 → badge 10', await badge(page, 'クッキー'), 10);
    t.eq('決定 → total', await total(page), '￥2,300');

    await touchHold(page, ctx, 'クッキー');
    t.eq('in the cart → starts at the current quantity', await page.inputValue('#qty-dialog-input'), '10');
    await page.fill('#qty-dialog-input', '4');
    await page.locator('#qty-dialog [data-qty-close]').tap();
    t.eq('やめる → no change', await cart(page), [['ブレンドコーヒー', 1], ['クッキー', 10]]);

    await touchHold(page, ctx, 'クッキー');
    await page.fill('#qty-dialog-input', '');
    await page.locator('#qty-dialog button[type="submit"]').tap();
    t.eq('empty + 決定 → no change', await cart(page), [['ブレンドコーヒー', 1], ['クッキー', 10]]);

    await touchHold(page, ctx, 'クッキー');
    await page.fill('#qty-dialog-input', '3');
    await page.press('#qty-dialog-input', 'Enter');
    t.eq('Enter in the field = 決定', await cart(page), [['ブレンドコーヒー', 1], ['クッキー', 3]]);

    await touchHold(page, ctx, 'クッキー');
    t.eq('in the cart → 「カートから外す」 is shown', await page.isVisible('#qty-dialog-remove'), true);
    await page.locator('#qty-dialog-remove').tap();
    t.eq('カートから外す', await cart(page), [['ブレンドコーヒー', 1]]);
    t.eq('カートから外す → badge gone', await badge(page, 'クッキー'), 0);

    await touchHold(page, ctx, '新刊');
    await page.fill('#qty-dialog-input', '0');
    await page.locator('#qty-dialog button[type="submit"]').tap();
    t.eq('0 for a product not in the cart → nothing added', await cart(page), [['ブレンドコーヒー', 1]]);

    await touchHold(page, ctx, '新刊');
    await page.waitForTimeout(500);
    await page.mouse.click(5, 5); // 背景
    t.eq('tapping the backdrop closes it', await dialogOpen(page), false);
    t.eq('backdrop → no change', await cart(page), [['ブレンドコーヒー', 1]]);

    // ---- スクロール(指が動いた)・短いタッチでは開かない ----
    await touchHold(page, ctx, 'ステッカー', { move: 30 });
    t.eq('finger moved (scroll) → no dialog', await dialogOpen(page), false);
    await touchHold(page, ctx, 'ステッカー', { ms: 150 });
    t.eq('short touch → no dialog', await dialogOpen(page), false);
    t.eq('short touch → adds 1', await badge(page, 'ステッカー'), 1);

    // ---- 売上の編集: 同じ商品が単価違いで2行 ----
    await page.locator('#cart-clear-button').evaluate((b) => b.click());
    await page.evaluate(async () => {
      const id = (await window.ProductDB.getAll()).find((p) => p.code === 'P-1').id;
      window.RegisterView.startEdit({ id: 'S-1', date: '2026-12-01', createdAt: '2026-12-01T10:00:00.000Z', note: '', items: [
        { productId: id, productName: 'ブレンドコーヒー', unitPrice: 300, quantity: 2 },
        { productId: id, productName: 'ブレンドコーヒー', unitPrice: 250, quantity: 1 },
      ] });
    });
    await page.waitForFunction(() => location.hash === '#sales');
    const rows = () => page.evaluate(() => [...document.querySelectorAll('.cart-row')].map((r) => [Number(r.querySelector('.line-item-price').value), Number(r.querySelector('.line-item-qty').value)]));
    t.eq('edit: badge is the sum of both rows', await badge(page, 'ブレンド'), 3);
    await tile(page, 'ブレンド').locator('.product-tile__minus').tap();
    t.eq('edit: − takes from the last row (removed at 0)', await rows(), [[300, 2]]);
    await touchHold(page, ctx, 'ブレンド');
    t.eq('edit: dialog subtotal uses the row price', await page.locator('#qty-dialog-subtotal').innerText(), '￥600');
    await page.fill('#qty-dialog-input', '5');
    await page.locator('#qty-dialog button[type="submit"]').tap();
    t.eq('edit: increase goes to the last row', await rows(), [[300, 5]]);
    await page.locator('#sale-cancel-edit-button').evaluate((b) => b.click());
    // 編集をやめると売上履歴に戻るので、レジに戻る
    await page.locator('.tab-nav__btn[data-view="sales"]').tap();
    await page.waitForSelector('.product-tile');

    // ---- 並べ替え中は「－」も長押しの数量入力も出ない ----
    await tile(page, 'クッキー').tap();
    await page.locator('#tile-arrange-button').tap();
    t.eq('arranging: − is hidden', await tile(page, 'クッキー').locator('.product-tile__minus').isVisible(), false);
    await touchHold(page, ctx, 'クッキー', { ms: 300 }); // 並べ替えの長押し(ドラッグ開始)より短く
    t.eq('arranging: long press does not open the quantity dialog', await dialogOpen(page), false);
    await page.locator('#arrange-done-button').tap();
    await page.waitForSelector('.product-tile');
    t.eq('after arranging: − is back', await tile(page, 'クッキー').locator('.product-tile__minus').isVisible(), true);

    await ctx.close();
  }

  // ===== マウス(PC・iPad のトラックパッド): 右クリックで開く =====
  {
    const { ctx, page } = await setup(IPAD_DESKTOP);
    await tile(page, '新刊').click();
    await tile(page, '新刊').click({ button: 'right' });
    t.eq('right click opens the dialog', await dialogOpen(page), true);
    t.eq('right click does not add', await badge(page, '新刊'), 1);
    await page.locator('#qty-dialog [data-qty-step="1"]').click();
    await page.locator('#qty-dialog button[type="submit"]').click();
    t.eq('mouse: + then 決定', await badge(page, '新刊'), 2);
    await tile(page, '新刊').click({ button: 'right' });
    await page.keyboard.press('Escape');
    t.eq('Escape closes', await dialogOpen(page), false);
    await tile(page, '新刊').click();
    t.eq('next normal click still adds 1', await badge(page, '新刊'), 3);
    await tile(page, '新刊').locator('.product-tile__minus').click();
    t.eq('mouse: − works too', await badge(page, '新刊'), 2);
    await ctx.close();
  }

  await browser.close();
  server.close();
});
