// 売上の読み取り件数(Firestore の無料枠は1日あたりの読み取り件数で決まる):
// 売上をリアルタイム購読している間は、レポート画面・履歴の再読み込みで全件をサーバーから
// 読み直さず、購読で最新に保たれたローカルキャッシュから読む。他の端末の売上もきちんと入る。
import { runTest, startServer, launchBrowser, watchErrors, IPAD } from '../lib/harness.mjs';

await runTest('sales-read-cost', async (t) => {
  const server = startServer();
  const browser = await launchBrowser();
  const ctx = await browser.newContext(IPAD);

  async function device(tag) {
    const page = await ctx.newPage();
    watchErrors(t, page, tag);
    await page.addInitScript(() => { window.__SERVER_DELAY = 200; });
    return page;
  }
  const serverReads = (page) => page.evaluate(() => window.__mockServerReads || 0);
  const saleCount = (page) => page.locator('#report-stat-tiles .stat-tile__value').nth(1).innerText();
  const addSale = (page, qty) => page.evaluate(async (q) => {
    const p = (await window.ProductDB.getAll())[0];
    await window.SalesDB.add({ note: '', items: [{ productId: p.id, productName: p.name, unit: '冊', unitPrice: p.price, quantity: q }] });
  }, qty);

  const A = await device('A');
  await A.goto(`${server.base}/#settings`);
  await A.evaluate(async () => {
    await window.ProductDB.add({ code: 'P-001', name: '新刊', price: 1000, category: '頒布物', stock: 50, unit: '冊' });
  });
  await addSale(A, 1);
  await addSale(A, 2);

  // ----- レポート画面を開く: キャッシュから読むのでサーバー読み取りは発生しない -----
  await A.evaluate(() => { location.hash = 'reports'; });
  await A.waitForFunction(() => document.querySelectorAll('#report-stat-tiles .stat-tile__value').length > 1);
  t.eq('レポートに売上2件', await saleCount(A), '2件');
  t.eq('レポートを開いてもサーバーから全件を読み直さない', await serverReads(A), 0);

  // ----- 別の端末(B)で売上: A のレポートを開き直すと反映されている -----
  const B = await device('B');
  await B.goto(`${server.base}/#settings`);
  await B.waitForFunction(async () => (await window.ProductDB.getAll()).length === 1);
  await addSale(B, 3);
  await A.waitForTimeout(500); // A の購読に B の売上が届くまで
  await A.evaluate(() => { location.hash = 'sales'; });
  await A.waitForTimeout(200);
  await A.evaluate(() => { location.hash = 'reports'; });
  await A.waitForFunction(() => document.querySelectorAll('#report-stat-tiles .stat-tile__value')[1]?.textContent === '3件', null, { timeout: 5000 })
    .catch(() => {});
  t.eq('B の売上も A のレポートに入る', await saleCount(A), '3件');

  // ----- 履歴の再読み込み(refreshList)も同じ -----
  await A.evaluate(() => { location.hash = 'history'; });
  await A.waitForTimeout(300);
  await A.evaluate(() => window.HistoryView?.refreshList());
  t.eq('タブを行き来・履歴を再読み込みしてもサーバー読み取りは 0 のまま', await serverReads(A), 0);

  // ----- 購読がひとつもないとき(キャッシュの鮮度が保証されない)はサーバーから読む -----
  const C = await device('C');
  await C.addInitScript(() => {
    // app.js が起動時に始める購読を止めて、購読なしの状態を作る
    Object.defineProperty(window, 'SalesDB', {
      configurable: true,
      set(v) {
        const original = v.subscribe;
        v.subscribe = (cb) => (window.__allowSubscribe ? original.call(v, cb) : () => {});
        Object.defineProperty(window, 'SalesDB', { value: v, writable: true, configurable: true });
      },
    });
  });
  await C.goto(`${server.base}/#settings`);
  const got = await C.evaluate(async () => (await window.SalesDB.getAll()).length);
  t.eq('購読なしでも全件が読める', got, 3);
  t.eq('購読なしのときはサーバーから読む', await serverReads(C), 1);

  await browser.close();
  server.close();
});
