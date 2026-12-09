// 在庫を管理しないモード(在庫を増減せず販売数を積み上げ、商品マスタの販売数表示とマイナス在庫編集、
// イベント開始/締め/レポート集計、管理モード復帰後の削除でも在庫を誤復元しない)とヘルプダイアログ。
import { runTest, startServer, launchBrowser, watchErrors, IPAD, PHONE } from '../lib/harness.mjs';

await runTest('count-only-and-help', async (t) => {
  const server = startServer();
  const browser = await launchBrowser();

  {
    const page = await (await browser.newContext(IPAD)).newPage();
    watchErrors(t, page, 'ipad');
    page.on('dialog', (d) => d.accept());

    await page.goto(`${server.base}/#products`);
    await page.evaluate(async () => {
      await window.ProductDB.add({ code: 'P-01', name: '新刊A', price: 1000, stock: 10, unit: '冊' });
      await window.ProductDB.add({ code: 'P-02', name: 'ゼロ在庫本', price: 500, stock: -1, unit: '冊' });
    });
    await page.reload();
    await page.waitForSelector('#product-table tbody tr');

    // Switch to count-only mode in settings
    await page.locator('.tab-nav__btn[data-view="settings"]').tap();
    await page.locator('input[name="settings-inventory-mode"][value="count_only"]').check();
    t.eq('mode persisted', await page.evaluate(() => window.App.getInventoryMode()), 'count_only');
    t.eq('show-stock setting hidden in count-only mode', await page.locator('#show-stock-setting').isHidden(), true);

    // Start a count-only event
    await page.locator('.tab-nav__btn[data-view="products"]').tap();
    await page.waitForSelector('#product-table tbody tr');
    t.eq('mode banner visible', await page.locator('#product-mode-banner').isVisible(), true);
    t.eq('column header reads 販売数', await page.textContent('.sort-btn[data-sort="stock"]'), '販売数');
    await page.click('#event-start-button');
    await page.fill('#event-name', '在庫なしイベント');
    await page.click('#event-form-submit');
    await page.waitForTimeout(300);

    // Register: no sold-out dimming/warning, shows sold counts accumulating
    await page.locator('.tab-nav__btn[data-view="sales"]').tap();
    await page.waitForSelector('.product-tile');
    t.eq('zero-stock product not marked sold-out', await page.locator('.product-tile.is-sold-out').count(), 0);
    await page.locator('.product-tile', { hasText: '新刊A' }).tap();
    await page.locator('.product-tile', { hasText: '新刊A' }).tap();
    await page.locator('.product-tile', { hasText: 'ゼロ在庫本' }).tap();
    t.eq('no stock shortage warning in cart', await page.locator('.cart-row__warn').count(), 0);
    await page.locator('#sale-submit-button').tap();
    await page.locator('[data-tender="exact"]').tap();
    await page.locator('#checkout-confirm').tap();
    await page.locator('[data-checkout="next"]').tap();
    await page.waitForTimeout(300);

    t.eq('stock untouched after count-only checkout', await page.evaluate(async () => (await window.ProductDB.findByCode('P-01')).stock), 10);
    t.eq('tile displays accumulated sold count', await page.locator('.product-tile', { hasText: '新刊A' }).locator('.product-tile__stock').innerText(), '販売 2冊');

    // Products view: allows editing name of product with untouched -1 stock
    await page.locator('.tab-nav__btn[data-view="products"]').tap();
    await page.waitForSelector('#product-table tbody tr');
    t.match('summary shows sold total', await page.textContent('#summary-stats'), /イベント販売合計: 3点/);
    await page.locator('#product-table tbody tr', { hasText: 'ゼロ在庫本' }).locator('button', { hasText: '編集' }).click();
    await page.fill('#field-name', 'ゼロ在庫本(改)');
    await page.click('#submit-button');
    await page.waitForTimeout(300);
    t.eq('product with untouched -1 stock saved', await page.evaluate(async () => (await window.ProductDB.findByCode('P-02')).name), 'ゼロ在庫本(改)');

    // Close event and check report sales-count table
    await page.click('#event-close-button');
    await page.waitForTimeout(300);
    await page.locator('.tab-nav__btn[data-view="reports"]').tap();
    await page.waitForTimeout(300);
    const eventOpt = await page.$eval('#report-preset', (s) => [...s.options].find((o) => o.value.startsWith('event:')).value);
    await page.selectOption('#report-preset', eventOpt);
    await page.waitForTimeout(300);
    t.eq('count-only report heading reads 販売数の集計', await page.textContent('#reconcile-heading'), '販売数の集計');
    t.match('count-only report table shown', await page.textContent('#reconcile-note'), /在庫を管理しないモードの集計です/);

    // Switch back to managed mode and verify JSON re-import preserves stockManaged: false
    const exportedSales = await page.evaluate(async () => (await window.SalesDB.getAll()).map(({ pending, ...rest }) => rest));
    await page.locator('.tab-nav__btn[data-view="settings"]').tap();
    await page.locator('input[name="settings-inventory-mode"][value="managed"]').check();
    await page.locator('.tab-nav__btn[data-view="history"]').tap();
    await page.waitForSelector('#sale-table-body tr');
    await page.setInputFiles('#sale-import-input', {
      name: 'count-only-sales.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(exportedSales)),
    });
    await page.waitForTimeout(400);
    t.eq('re-imported count-only sale preserves stockManaged: false', await page.evaluate(async () => (await window.SalesDB.getAll())[0]?.stockManaged), false);
    await page.locator('#sale-table-body button[data-action="delete"]').first().click();
    await page.waitForTimeout(300);
    t.eq('deleting count-only sale never alters stock in managed mode', await page.evaluate(async () => (await window.ProductDB.findByCode('P-01')).stock), 10);

    // Help dialog: open, search, empty state, close
    await page.click('#header-help-button');
    t.eq('help dialog opens', await page.locator('#help-dialog').evaluate((d) => d.open), true);
    await page.fill('#help-search-input', '並べ替え');
    t.eq('search narrows visible help cards', await page.locator('#help-sections [data-help-item]:visible').count(), 1);
    await page.fill('#help-search-input', '存在しないキーワードxyz');
    t.eq('empty state shown on no match', await page.locator('#help-empty-state').isVisible(), true);
    await page.click('#help-dialog [data-help-close]');
    t.eq('help dialog closes', await page.locator('#help-dialog').evaluate((d) => d.open), false);
  }

  // Phone viewport: help button & arrange mode must not cause horizontal overflow
  {
    const page = await (await browser.newContext(PHONE)).newPage();
    watchErrors(t, page, 'phone');
    await page.goto(`${server.base}/#sales`);
    await page.waitForTimeout(300);
    t.eq('phone header with help button: no overflow', await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.locator('#header-help-button').tap();
    t.eq('phone help dialog opens', await page.locator('#help-dialog').evaluate((d) => d.open), true);
    await page.locator('#help-dialog [data-help-close]').first().tap();
  }

  await browser.close();
  server.close();
});
