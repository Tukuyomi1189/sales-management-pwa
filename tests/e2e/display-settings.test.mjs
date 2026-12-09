// 表示の設定: 初期値(シンプル)、テーマの切り替え、色・角の形・影・明るさの個別調整、
// 好きな色の読みやすさの自動調整、再読み込み後の保持、別タブへの反映、初期値に戻す、壊れた保存値。
import { runTest, startServer, launchBrowser, watchErrors, IPAD_DESKTOP } from '../lib/harness.mjs';

// WCAG のコントラスト比("rgb(r, g, b)" 同士)
function contrast(a, b) {
  const lum = (s) => {
    const [r, g, bl] = s.match(/\d+/g).slice(0, 3).map((v) => {
      const c = Number(v) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

await runTest('display-settings', async (t) => {
  const server = startServer();
  const browser = await launchBrowser();
  const ctx = await browser.newContext({ ...IPAD_DESKTOP, colorScheme: 'light' });
  const page = await ctx.newPage();
  watchErrors(t, page);

  const state = () => page.evaluate(() => {
    const root = document.documentElement;
    const cs = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop];
    return {
      scheme: root.dataset.scheme,
      shape: root.dataset.shape,
      depth: root.dataset.depth,
      primaryBg: cs('.btn--primary', 'backgroundColor'),
      primaryText: cs('.btn--primary', 'color'),
      panelRadius: cs('.panel', 'borderTopLeftRadius'),
      panelShadow: cs('.panel', 'boxShadow'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      themeColor: document.querySelector('meta[name="theme-color"]').content,
    };
  });
  const checked = (name) => page.evaluate((n) => document.querySelector(`input[name="${n}"]:checked`)?.value ?? null, name);
  const choose = (name, value) => page.locator(`input[name="${name}"][value="${value}"]`).locator('xpath=..').click();

  // 表示の設定は閉じた状態で始まるので、見出しをタップして開く
  const openDisplay = async () => {
    await page.waitForSelector('#display-settings-heading');
    if (!(await page.evaluate(() => document.getElementById('display-settings').open))) await page.click('#display-settings > summary');
  };

  await page.goto(`${server.base}/#settings`);
  await page.waitForSelector('#display-settings-heading');

  // ===== 設定画面: レジの設定だけ開いていて、ほかは閉じている =====
  t.eq('settings groups: order and open state', await page.evaluate(() => [...document.querySelectorAll('[data-view-panel="settings"] > details')].map((d) => [d.id, d.open])),
    [['register-settings', true], ['display-settings', false], ['workspace-settings', false], ['help-settings', false]]);
  t.eq('closed headers show the current value', [await page.locator('#display-settings-summary').innerText(), await page.locator('#workspace-code-summary').innerText()], ['シンプル', 'TESTCODE']);
  t.eq('closed group hides its controls', await page.isVisible('#display-reset-button'), false);
  await openDisplay();
  t.eq('tapping the header opens it', await page.isVisible('#display-reset-button'), true);
  t.eq('value is hidden while open', await page.isVisible('#display-settings-summary'), false);

  // ===== 初期値: シンプル(紺・角ばる・影なし)、明るさは端末に合わせる =====
  let s = await state();
  t.eq('default: data attributes', [s.scheme, s.shape, s.depth], ['light', 'square', 'flat']);
  t.eq('default: navy primary button', s.primaryBg, 'rgb(43, 76, 126)');
  t.eq('default: white text on primary', s.primaryText, 'rgb(255, 255, 255)');
  t.eq('default: small corners, no shadow', [s.panelRadius, s.panelShadow], ['4px', 'none']);
  t.eq('default: theme-color follows the accent', s.themeColor, '#2b4c7e');
  t.eq('default: radios', [await checked('display-preset'), await checked('display-accent'), await checked('display-shape'), await checked('display-scheme')], ['simple', 'navy', 'square', 'auto']);
  t.eq('default: shadow unchecked', await page.isChecked('#display-shadow-input'), false);

  // ===== テーマ「従来」: 以前の見た目(青・丸い・影あり) =====
  await choose('display-preset', 'classic');
  s = await state();
  t.eq('classic: data attributes', [s.shape, s.depth], ['round', 'shadow']);
  t.eq('classic: previous blue', s.primaryBg, 'rgb(47, 111, 237)');
  t.eq('classic: previous radius', s.panelRadius, '10px');
  t.ok('classic: panel has a shadow', s.panelShadow !== 'none', s.panelShadow);
  t.eq('classic: individual radios follow', [await checked('display-accent'), await checked('display-shape')], ['blue', 'round']);
  t.eq('classic: shadow checked', await page.isChecked('#display-shadow-input'), true);
  t.match('classic: message', await page.locator('#display-settings-message').innerText(), /従来/);

  await page.reload();
  await openDisplay();
  s = await state();
  t.eq('classic is kept after reload', [s.shape, s.depth, s.primaryBg], ['round', 'shadow', 'rgb(47, 111, 237)']);
  t.eq('preset radio after reload', await checked('display-preset'), 'classic');

  // ===== 個別に調整するとテーマは「どれでもない」になる =====
  await choose('display-accent', 'green');
  await choose('display-shape', 'square');
  s = await state();
  t.eq('green accent', s.primaryBg, 'rgb(46, 125, 91)');
  t.eq('square corners', s.panelRadius, '4px');
  t.eq('no preset matches (green + square + shadow)', await checked('display-preset'), null);
  t.match('hint says customized', await page.locator('#display-preset-hint').innerText(), /個別に調整/);
  t.eq('closed header says customized', await page.evaluate(() => document.getElementById('display-settings-summary').textContent), '個別に調整');
  await page.click('#display-shadow-input');
  t.eq('shadow off', (await state()).panelShadow, 'none');
  await choose('display-shape', 'soft');
  t.eq('soft corners', (await state()).panelRadius, '8px');

  // ===== 明るさ: ダーク固定 / ライト固定 / 端末に合わせる =====
  await choose('display-scheme', 'dark');
  s = await state();
  t.eq('dark: data-scheme', s.scheme, 'dark');
  t.eq('dark: dark background', s.bodyBg, 'rgb(18, 20, 23)');
  t.eq('dark: lighter green for dark background', s.primaryBg, 'rgb(95, 191, 143)');
  t.eq('dark: swatches show dark-mode colors', await page.evaluate(() => getComputedStyle(document.querySelector('.choice__swatch[data-accent="navy"]')).backgroundColor), 'rgb(138, 169, 214)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await choose('display-scheme', 'light');
  t.eq('light is fixed even when the device is dark', (await state()).bodyBg, 'rgb(245, 246, 248)');
  await choose('display-scheme', 'auto');
  t.eq('auto follows the device (dark)', (await state()).scheme, 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.scheme === 'light', null, { timeout: 3000 }).catch(() => {});
  t.eq('auto follows a device change (light)', (await state()).scheme, 'light');

  // ===== 好きな色: 薄い色は読める濃さに寄せ、文字色も合わせる =====
  await page.fill('#display-custom-color', '#ffe14d');
  s = await state();
  t.eq('custom color selects the custom choice', await checked('display-accent'), 'custom');
  t.ok('light custom color is darkened to stay readable on white', contrast(s.primaryBg, 'rgb(255, 255, 255)') >= 3, s.primaryBg);
  t.ok('text on the custom color is readable', contrast(s.primaryBg, s.primaryText) >= 3, [s.primaryBg, s.primaryText]);
  await page.fill('#display-custom-color', '#7a1f3d');
  t.eq('dark custom color is used as is', (await state()).primaryBg, 'rgb(122, 31, 61)');
  await choose('display-scheme', 'dark');
  s = await state();
  t.ok('dark custom color is lightened on the dark background', contrast(s.primaryBg, 'rgb(27, 30, 35)') >= 3, s.primaryBg);
  t.ok('text on it is readable', contrast(s.primaryBg, s.primaryText) >= 3, [s.primaryBg, s.primaryText]);

  // ===== 別のタブにも反映される =====
  const other = await ctx.newPage();
  watchErrors(t, other, 'other tab');
  await other.goto(`${server.base}/#sales`);
  await other.waitForLoadState('domcontentloaded');
  await choose('display-preset', 'soft');
  await other.waitForFunction(() => document.documentElement.dataset.shape === 'soft');
  t.eq('other tab follows', await other.evaluate(() => getComputedStyle(document.querySelector('.btn--primary')).backgroundColor), 'rgb(95, 191, 143)');
  await other.close();

  // ===== 初期値に戻す =====
  await page.click('#display-reset-button');
  s = await state();
  t.eq('reset: back to simple + auto', [s.scheme, s.shape, s.depth, s.primaryBg], ['light', 'square', 'flat', 'rgb(43, 76, 126)']);
  t.eq('reset: radios', [await checked('display-preset'), await checked('display-scheme')], ['simple', 'auto']);
  t.eq('closed header follows the theme', await page.evaluate(() => document.getElementById('display-settings-summary').textContent), 'シンプル');

  // ===== 保存値が壊れていても初期値で表示する =====
  await page.evaluate(() => localStorage.setItem('sales-management-display', '{"accent":"purple","shape":42,"scheme":"x",'));
  await page.reload();
  await openDisplay();
  s = await state();
  t.eq('broken value: defaults', [s.shape, s.depth, s.primaryBg], ['square', 'flat', 'rgb(43, 76, 126)']);
  await page.evaluate(() => localStorage.setItem('sales-management-display', JSON.stringify({ accent: 'purple', shape: 'round', shadow: 'yes', customColor: 'red' })));
  await page.reload();
  await openDisplay();
  s = await state();
  t.eq('partly invalid value: valid parts kept, others default', [s.shape, s.depth, s.primaryBg], ['round', 'flat', 'rgb(43, 76, 126)']);

  await browser.close();
  server.close();
});
