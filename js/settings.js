/* 設定 view: workspace (shared) code for real-time sales sync, and legacy local-sales upload. */

(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const workspaceCodeDisplay = $('workspace-code-display');
  const workspaceCodeCopyButton = $('workspace-code-copy');
  const workspaceCodeJoinButton = $('workspace-code-join');
  const workspaceMigrateButton = $('workspace-migrate-button');
  const workspaceMessage = $('workspace-message');

  function showWorkspaceMessage(message, isError = false) {
    workspaceMessage.textContent = message;
    workspaceMessage.classList.toggle('is-error', isError);
  }

  function renderWorkspaceCode() {
    workspaceCodeDisplay.textContent = window.Cloud.getWorkspaceId();
    // 閉じた見出しにもコードを出し、開かなくても確認できるようにする
    $('workspace-code-summary').textContent = window.Cloud.getWorkspaceId();
  }

  workspaceCodeCopyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.Cloud.getWorkspaceId());
      showWorkspaceMessage('共有コードをコピーしました。');
    } catch (err) {
      console.error(err);
      showWorkspaceMessage('コピーに失敗しました。手動で選択してコピーしてください。', true);
    }
  });

  workspaceCodeJoinButton.addEventListener('click', () => {
    const input = window.prompt('参加する共有コードを入力してください(他の端末に表示されているコード):', '');
    if (input == null || !input.trim()) return;
    try {
      window.Cloud.setWorkspaceId(input);
    } catch (err) {
      showWorkspaceMessage(err.message, true);
      return;
    }
    showWorkspaceMessage('共有コードを変更しました。反映のためページを再読み込みします…');
    setTimeout(() => location.reload(), 800);
  });

  /**
   * 旧ローカル売上のクラウド上のID。端末内の番号(1, 2, 3…)は他の端末と重なるので使わず、
   * 売上の中身(登録日時・日付・明細)のハッシュから決める。同じ売上なら何度アップロードしても
   * 同じIDになって上書きされ(重複しない)、別の端末の売上とは重ならない。
   * ハッシュを作れない環境(secure context 以外)では null を返し、従来どおり新しいIDで登録する。
   */
  async function legacySaleCloudId(sale) {
    if (!window.crypto?.subtle) return null;
    const key = JSON.stringify([sale.createdAt ?? null, sale.date ?? null, sale.items ?? null]);
    const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return `legacy-${hex.slice(0, 32)}`;
  }

  workspaceMigrateButton.addEventListener('click', async () => {
    const ok = window.confirm(
      'この端末にローカル保存されている過去の売上データを、現在の共有コードのクラウドにアップロードします。' +
      '在庫数は変更されません。同じデータをもう一度アップロードしても重複せず、上書きされます。続けますか?'
    );
    if (!ok) return;

    workspaceMigrateButton.disabled = true;
    try {
      const localSales = await window.LegacyLocalSalesDB.getAll();
      if (localSales.length === 0) {
        showWorkspaceMessage('アップロード対象のローカル売上データはありませんでした。');
        return;
      }
      // Their ids are this device's IndexedDB numbers (1, 2, 3…), which other devices also
      // use: replace them with content-based ids (see legacySaleCloudId) so an upload never
      // overwrites another device's sale, and uploading twice doesn't duplicate.
      const prepared = [];
      for (const { id, ...rest } of localSales) {
        const cloudId = await legacySaleCloudId(rest);
        prepared.push(cloudId ? { ...rest, id: cloudId } : rest);
      }
      await window.SalesDB.bulkImport(prepared);
      showWorkspaceMessage(`${localSales.length}件のローカル売上データをアップロードしました。`);
    } catch (err) {
      console.error(err);
      showWorkspaceMessage('アップロードに失敗しました: ' + err.message, true);
    } finally {
      workspaceMigrateButton.disabled = false;
    }
  });

  // ---------- One-time upload of this device's old local product master to the cloud ----------

  const productUploadButton = $('product-upload-button');
  let uploading = false;

  async function uploadLocalProducts() {
    if (uploading) return;
    const localCount = (await window.LocalProductDB.getAll()).length;
    if (localCount === 0) {
      window.App.showToast('この端末には、アップロードする商品がありません。');
      return;
    }
    const ok = window.confirm(
      `この端末の商品マスタ(${localCount}件)を、共有コード「${window.Cloud.getWorkspaceId()}」のクラウドへアップロードします。` +
      '在庫数もそのまま引き継ぎます。商品コードが同じ商品がすでにクラウドにある場合は、その商品は上げません(重複防止)。続けますか?'
    );
    if (!ok) return;
    uploading = true;
    productUploadButton.disabled = true;
    try {
      const { added, skipped } = await window.ProductDB.uploadLocalProducts();
      window.App.showToast(`${added}件の商品をクラウドへアップロードしました${skipped ? `(${skipped}件は商品コードが同じため省略)` : ''}。`);
      await window.RegisterView?.reloadProducts();
      window.ProductsView?.refreshList();
      window.ProductsView?.renderCloudBanner();
    } catch (err) {
      console.error(err);
      window.App.showToast('アップロードに失敗しました: ' + err.message, true);
    } finally {
      uploading = false;
      productUploadButton.disabled = false;
    }
  }

  productUploadButton.addEventListener('click', uploadLocalProducts);
  window.SettingsView = { uploadLocalProducts };

  // ---------- お預かりボタンの金額 (per device; stored by js/register.js) ----------

  const tenderForm = $('tender-settings-form');
  const tenderInput = $('tender-amounts-input');
  const tenderList = $('tender-amounts-preview');
  const tenderReset = $('tender-amounts-reset');
  const tenderMessage = $('tender-settings-message');
  const MAX_TENDER_AMOUNTS = window.RegisterView.maxTenderAmounts;

  function showTenderMessage(message, isError = false) {
    tenderMessage.textContent = message;
    tenderMessage.classList.toggle('is-error', isError);
  }

  // 会計画面と同じ並び(「ちょうど」+ 金額)で表示し、金額ごとに × の削除ボタンを付ける。
  // 残り1つのときは消せない(空にすると初期値に戻ってしまうため)。
  function renderTenderList(amounts) {
    const fmt = (n) => window.App.formatCurrency(n);
    const removable = amounts.length > 1;
    tenderList.innerHTML = '<span class="tender-chip tender-chip--exact" role="listitem">ちょうど</span>' +
      amounts.map((n) => `<span class="tender-chip" role="listitem">+${fmt(n)}` +
        (removable ? `<button type="button" class="tender-chip__remove" data-tender-remove="${n}" aria-label="+${fmt(n)} を削除">×</button>` : '') +
        '</span>').join('');
  }

  function loadTenderSettings() {
    // 追加欄の入力途中の値は残す(タブを切り替えた直後に入力しても消えないように)
    renderTenderList(window.RegisterView.getTenderAmounts());
    showTenderMessage('');
  }

  tenderInput.addEventListener('input', () => showTenderMessage(''));

  // 追加: スマホの数字キーボードで1つずつ入れられるようにする。
  // 「300 500」や「300,500」のように複数まとめて貼り付けた場合も受け付ける。
  tenderForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const fmt = (n) => window.App.formatCurrency(n);
    const current = window.RegisterView.getTenderAmounts();
    const input = window.RegisterView.parseTenderAmounts(tenderInput.value);
    if (input.length === 0) {
      showTenderMessage('1〜1,000,000 の金額を入力してください(例: 500)。', true);
      return;
    }
    const added = input.filter((n) => !current.includes(n));
    if (added.length === 0) {
      showTenderMessage(`${input.map((n) => '+' + fmt(n)).join('・')} はすでにあります。`, true);
      return;
    }
    if (current.length + added.length > MAX_TENDER_AMOUNTS) {
      showTenderMessage(`金額ボタンは最大${MAX_TENDER_AMOUNTS}個です。× で削除してから追加してください。`, true);
      return;
    }
    const saved = window.RegisterView.setTenderAmounts([...current, ...added]);
    tenderInput.value = '';
    renderTenderList(saved);
    showTenderMessage(`${added.map((n) => '+' + fmt(n)).join('・')} を追加しました。次の会計から使えます。`);
  });

  tenderList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-tender-remove]');
    if (!button) return;
    const amount = Number(button.dataset.tenderRemove);
    const current = window.RegisterView.getTenderAmounts();
    if (current.length <= 1) return;
    const saved = window.RegisterView.setTenderAmounts(current.filter((n) => n !== amount));
    renderTenderList(saved);
    showTenderMessage(`+${window.App.formatCurrency(amount)} を削除しました。`);
    // 削除したボタンが消えるので、フォーカスを追加欄へ移す
    tenderInput.focus({ preventScroll: true });
  });

  tenderReset.addEventListener('click', () => {
    const saved = window.RegisterView.setTenderAmounts([]);
    renderTenderList(saved);
    showTenderMessage('初期値に戻しました。');
  });

  // ---------- 在庫管理モード (per device; stored by js/app.js) ----------

  const inventoryModeRadios = document.querySelectorAll('input[name="settings-inventory-mode"]');
  const inventoryModeMessage = $('inventory-mode-message');
  const showStockSetting = $('show-stock-setting');
  const settingsHelpButton = $('settings-help-button');

  function renderInventoryModeSettings() {
    const mode = window.App?.getInventoryMode?.() || 'managed';
    for (const radio of inventoryModeRadios) radio.checked = radio.value === mode;
    if (showStockSetting) showStockSetting.hidden = mode === 'count_only';
  }

  for (const radio of inventoryModeRadios) {
    radio.addEventListener('change', () => {
      if (!radio.checked || !window.App?.setInventoryMode) return;
      const mode = window.App.setInventoryMode(radio.value);
      renderInventoryModeSettings();
      if (inventoryModeMessage) {
        inventoryModeMessage.textContent = mode === 'count_only'
          ? '「在庫を管理しないモード」に切り替えました(在庫数は増減せず、販売数のみ積み上げます)。'
          : '「在庫管理モード」に切り替えました(会計に応じて在庫を自動増減します)。';
      }
    });
  }

  if (settingsHelpButton) {
    settingsHelpButton.addEventListener('click', () => window.App?.openHelp?.());
  }

  window.addEventListener('app-inventory-mode-change', renderInventoryModeSettings);

  // ---------- 在庫数の表示 (per device; stored by js/register.js) ----------

  const showStockInput = $('show-stock-input');
  const showStockMessage = $('show-stock-message');

  showStockInput.addEventListener('change', () => {
    const on = window.RegisterView.setShowStock(showStockInput.checked);
    showStockInput.checked = on;
    showStockMessage.textContent = on ? '在庫数を表示します。' : '在庫数を隠しました(「在庫切れ」は表示されます)。';
  });

  // ---------- 表示の設定 (per device; stored by js/theme.js) ----------

  const Display = window.DisplaySettings;
  const presetRadios = document.querySelectorAll('input[name="display-preset"]');
  const accentRadios = document.querySelectorAll('input[name="display-accent"]');
  const shapeRadios = document.querySelectorAll('input[name="display-shape"]');
  const schemeRadios = document.querySelectorAll('input[name="display-scheme"]');
  const customColorInput = $('display-custom-color');
  const shadowInput = $('display-shadow-input');
  const presetHint = $('display-preset-hint');
  const displayMessage = $('display-settings-message');
  const PRESET_HINT = presetHint ? presetHint.textContent : '';

  function renderDisplaySettings() {
    if (!Display) return;
    const s = Display.get();
    const preset = Display.matchingPreset(s);
    for (const r of presetRadios) r.checked = r.value === preset;
    for (const r of accentRadios) r.checked = r.value === s.accent;
    for (const r of shapeRadios) r.checked = r.value === s.shape;
    for (const r of schemeRadios) r.checked = r.value === s.scheme;
    shadowInput.checked = s.shadow;
    customColorInput.value = s.customColor;
    // 見本の丸は、今の明るさで実際に使われる色で塗る
    for (const sw of document.querySelectorAll('.choice__swatch[data-accent]')) {
      sw.style.setProperty('--swatch', Display.accentFor(sw.dataset.accent));
    }
    presetHint.textContent = preset ? PRESET_HINT : '色・角の形・影を個別に調整しています。テーマを選ぶと、まとめて切り替わります。';
    $('display-settings-summary').textContent = preset ? Display.PRESETS[preset].label : '個別に調整';
  }

  function changeDisplay(update, message) {
    if (!Display) return;
    update();
    renderDisplaySettings();
    displayMessage.textContent = message;
  }

  for (const r of presetRadios) {
    r.addEventListener('change', () => {
      if (r.checked) changeDisplay(() => Display.applyPreset(r.value), `テーマを「${Display.PRESETS[r.value].label}」にしました。`);
    });
  }
  for (const r of accentRadios) {
    r.addEventListener('change', () => {
      if (!r.checked) return;
      const label = r.value === 'custom' ? '好きな色' : Display.ACCENTS[r.value].label;
      changeDisplay(() => Display.set({ accent: r.value }), `色を「${label}」にしました。`);
    });
  }
  // 色を選んでいる途中(input)も表示を追いかけ、選び終わったとき(change)にお知らせする
  customColorInput.addEventListener('input', () => {
    Display.set({ accent: 'custom', customColor: customColorInput.value });
    renderDisplaySettings();
  });
  customColorInput.addEventListener('change', () => {
    changeDisplay(() => Display.set({ accent: 'custom', customColor: customColorInput.value }), '色を「好きな色」にしました。');
  });
  for (const r of shapeRadios) {
    r.addEventListener('change', () => {
      if (r.checked) changeDisplay(() => Display.set({ shape: r.value }), `角の形を「${r.parentElement.textContent.trim()}」にしました。`);
    });
  }
  shadowInput.addEventListener('change', () => {
    changeDisplay(() => Display.set({ shadow: shadowInput.checked }), shadowInput.checked ? '影を付けました。' : '影を消しました。');
  });
  for (const r of schemeRadios) {
    r.addEventListener('change', () => {
      if (r.checked) changeDisplay(() => Display.set({ scheme: r.value }), `画面の明るさを「${r.parentElement.textContent.trim()}」にしました。`);
    });
  }
  $('display-reset-button').addEventListener('click', () => {
    changeDisplay(() => Display.reset(), '表示の設定を初期値に戻しました。');
  });
  // 端末のダークモード切り替えや別のタブでの変更にも、見本と選択状態を合わせる
  window.addEventListener('display-settings-change', renderDisplaySettings);

  window.Router.onViewActivate('settings', () => {
    renderDisplaySettings();
    displayMessage.textContent = '';
    renderWorkspaceCode();
    renderInventoryModeSettings();
    if (inventoryModeMessage) inventoryModeMessage.textContent = '';
    loadTenderSettings();
    showStockInput.checked = window.RegisterView.getShowStock();
    showStockMessage.textContent = '';
  });
})();
