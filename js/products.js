/* Product master view: registration form, search, list, import/export. */

(() => {
  'use strict';

  const form = document.getElementById('product-form');
  const idField = document.getElementById('product-id');
  const codeField = document.getElementById('field-code');
  const nameField = document.getElementById('field-name');
  const categoryField = document.getElementById('field-category');
  const priceField = document.getElementById('field-price');
  const stockField = document.getElementById('field-stock');
  const unitField = document.getElementById('field-unit');
  const noteField = document.getElementById('field-note');
  const stockSourceField = document.getElementById('field-stock-source');
  const payeeField = document.getElementById('field-payee');
  const payeeOptions = document.getElementById('payee-options');
  const ageField = document.getElementById('field-age-restricted');
  const sortButtons = document.querySelectorAll('#product-table .sort-btn');
  const sortSelect = document.getElementById('product-sort-select');
  const formPanel = document.getElementById('product-form-panel');
  const addButton = document.getElementById('product-add-button');
  const formCloseButton = document.getElementById('product-form-close');

  // Phones: the list comes first; the registration form opens on demand (CSS ignores
  // .is-collapsed on wider screens, where the form is always shown).
  function setFormOpen(open) {
    formPanel.classList.toggle('is-collapsed', !open);
    addButton.hidden = open;
    if (open && window.App.isPhone()) formPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  setFormOpen(false);
  addButton.addEventListener('click', () => { setFormOpen(true); nameField.focus({ preventScroll: true }); });
  formCloseButton.addEventListener('click', () => { resetForm(); setFormOpen(false); });
  const stockSourceHint = document.getElementById('field-stock-source-hint');
  const stockReq = document.getElementById('field-stock-req');
  const modeBanner = document.getElementById('product-mode-banner');

  const formModeLabel = document.getElementById('form-mode-label');
  const submitButton = document.getElementById('submit-button');
  const cancelEditButton = document.getElementById('cancel-edit-button');
  const formMessage = document.getElementById('form-message');

  const searchInput = document.getElementById('search-input');
  const tableBody = document.getElementById('product-table-body');
  const emptyState = document.getElementById('empty-state');
  const summaryStats = document.getElementById('summary-stats');

  const exportButton = document.getElementById('export-button');
  const importInput = document.getElementById('import-input');

  const LOW_STOCK_THRESHOLD = 5;


  let allProducts = [];
  let editingId = null;
  let editingOriginalCode = '';
  let editingOriginalStock = null; // 在庫数 shown when editing started (see handleSubmit)

  const esc = (s) => window.App.escapeHtml(s);
  const isStockManaged = () => (window.App?.isStockManaged ? window.App.isStockManaged() : true);

  // ---------- Shared stock (在庫を共有する商品) ----------
  // A product with `stockSourceCode` uses the stock of the product with that code (see
  // ProductDB.getStockOwner in db.js). Linked by code because ids change on JSON import.

  const codeOf = (p) => String(p.code || '').trim();
  const sourceCodeOf = (p) => String(p.stockSourceCode || '').trim();

  function findByCode(code) {
    return code ? allProducts.find((p) => codeOf(p) === code) : undefined;
  }

  /** Products that share `product`'s stock (i.e. point at its code). */
  function dependentsOf(product, code = codeOf(product)) {
    return code ? allProducts.filter((p) => p.id !== product.id && sourceCodeOf(p) === code) : [];
  }

  function stockSourceOf(product) {
    const source = findByCode(sourceCodeOf(product));
    return source && source.id !== product.id ? source : undefined;
  }

  /** Fill the 「在庫を共有する商品」 select: only products with a code that don't themselves borrow stock (no chains). */
  function renderStockSourceOptions(selected = '') {
    const candidates = allProducts
      .filter((p) => codeOf(p) && !sourceCodeOf(p) && p.id !== editingId)
      .sort((a, b) => codeOf(a).localeCompare(codeOf(b), 'ja', { numeric: true }));
    stockSourceField.innerHTML = '<option value="">共有しない</option>' +
      candidates.map((p) => `<option value="${esc(codeOf(p))}">${esc(codeOf(p))} ${esc(p.name)}(在庫 ${esc(p.stock)})</option>`).join('');
    if (selected && !candidates.some((p) => codeOf(p) === selected)) {
      // Keep a dangling link visible instead of silently dropping it.
      stockSourceField.insertAdjacentHTML('beforeend', `<option value="${esc(selected)}">${esc(selected)}(見つかりません)</option>`);
    }
    stockSourceField.value = selected;

    // A product that others already borrow from can't borrow from someone else.
    const editing = editingId ? allProducts.find((p) => p.id === editingId) : null;
    const hasDependents = editing && dependentsOf(editing).length > 0;
    stockSourceField.disabled = !!hasDependents;
    stockSourceHint.textContent = hasDependents
      ? `この商品の在庫は ${dependentsOf(editing).map((p) => p.name).join('、')} と共有されています`
      : '無償譲渡用など、別の商品と在庫を共通にするときに選択';
    syncStockFieldState();
  }

  function syncStockFieldState() {
    const linked = !!stockSourceField.value;
    const managed = isStockManaged();
    if (modeBanner) modeBanner.hidden = managed;
    stockField.disabled = linked;
    stockField.required = !linked && managed;
    stockReq.hidden = linked || !managed;
    stockField.placeholder = linked
      ? '共有元の在庫を使用'
      : (managed ? '例: 10' : '任意(管理しないモード中は増減しません)');
    if (linked) stockField.value = '';
  }

  stockSourceField.addEventListener('change', syncStockFieldState);

  function resetForm() {
    form.reset();
    idField.value = '';
    editingId = null;
    editingOriginalCode = '';
    editingOriginalStock = null;
    renderStockSourceOptions('');
    formModeLabel.textContent = '商品を登録';
    submitButton.textContent = '登録する';
    cancelEditButton.hidden = true;
    formMessage.textContent = '';
    formMessage.classList.remove('is-error');
  }

  function startEdit(product) {
    editingId = product.id;
    editingOriginalCode = codeOf(product);
    idField.value = String(product.id);
    codeField.value = product.code || '';
    nameField.value = product.name || '';
    categoryField.value = product.category || '';
    priceField.value = product.price != null ? String(product.price) : '';
    stockField.value = product.stock != null ? String(product.stock) : '';
    editingOriginalStock = Number(product.stock) || 0;
    unitField.value = product.unit || '';
    noteField.value = product.note || '';
    payeeField.value = product.payee || '';
    ageField.checked = !!product.ageRestricted;
    renderStockSourceOptions(sourceCodeOf(product));

    setFormOpen(true);
    formModeLabel.textContent = `商品を編集中: ${product.name}`;
    submitButton.textContent = '更新する';
    cancelEditButton.hidden = false;
    formMessage.textContent = '';
    formMessage.classList.remove('is-error');

    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    nameField.focus();
  }

  function readFormValues() {
    const priceRaw = String(priceField.value ?? '').trim();
    const stockRaw = String(stockField.value ?? '').trim();
    return {
      code: codeField.value.trim(),
      name: nameField.value.trim(),
      category: categoryField.value.trim(),
      price: priceRaw === '' ? NaN : Number(priceRaw),
      stock: stockRaw === '' ? NaN : Number(stockRaw),
      unit: unitField.value.trim(),
      note: noteField.value.trim(),
      stockSourceCode: stockSourceField.value.trim(),
      payee: payeeField.value.trim(),
      ageRestricted: ageField.checked,
    };
  }

  function validate(values) {
    if (!values.name) return '商品名を入力してください。';
    if (!Number.isFinite(values.price) || values.price < 0) return '単価には0以上の数値を入力してください。';
    if (values.stockSourceCode) {
      if (values.stockSourceCode === values.code) return '自分自身とは在庫を共有できません。';
      values.stock = 0; // unused: the source product's stock is used
    } else if (!isStockManaged()) {
      const editing = editingId ? allProducts.find((p) => p.id === editingId) : null;
      if (String(stockField.value ?? '').trim() === '') {
        values.stock = editing ? (Number(editing.stock) || 0) : 0;
      } else if (editing && values.stock === (Number(editing.stock) || 0)) {
        // Allow saving edits to other fields even when untouched existing stock is negative.
        values.stock = Number(editing.stock) || 0;
      } else if (!Number.isInteger(values.stock) || values.stock < 0) {
        return '在庫数には0以上の整数を入力してください。';
      }
    } else if (!Number.isInteger(values.stock) || values.stock < 0) {
      return '在庫数には0以上の整数を入力してください。';
    }
    if (editingId) {
      const editing = allProducts.find((p) => p.id === editingId);
      const dependents = editing ? dependentsOf(editing, editingOriginalCode) : [];
      if (dependents.length && !values.code) {
        return `「${dependents.map((p) => p.name).join('、')}」がこの商品の在庫を共有しているため、商品コードを空にできません。`;
      }
    }
    if (values.code && allProducts.some((p) => p.id !== editingId && codeOf(p) === values.code)) {
      return `商品コード「${values.code}」は他の商品で使われています。`;
    }
    return null;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitButton.disabled) return; // guard against double-tap/double-click firing this twice

    const values = readFormValues();
    const error = validate(values);
    if (error) {
      formMessage.textContent = error;
      formMessage.classList.add('is-error');
      return;
    }

    submitButton.disabled = true;
    try {
      if (editingId) {
        const editing = allProducts.find((p) => p.id === editingId);
        const dependents = editing ? dependentsOf(editing, editingOriginalCode) : [];
        // Never send 在庫数 as a number: other devices may have sold this product since the
        // form was opened, and the number typed here would overwrite those sales. Unchanged →
        // leave stock alone; changed → apply only the difference (atomic increment).
        const { stock, ...rest } = values;
        const stockDelta = values.stockSourceCode ? 0 : stock - editingOriginalStock;
        await window.ProductDB.update(editingId, rest);
        if (stockDelta) await window.ProductDB.adjustOwnStock(editingId, stockDelta);
        // Code changed: re-point the products that share this product's stock.
        if (values.code !== editingOriginalCode) {
          for (const d of dependents) await window.ProductDB.update(d.id, { stockSourceCode: values.code });
        }
        window.App.showToast('商品を更新しました。');
      } else {
        await window.ProductDB.add(values);
        window.App.showToast('商品を登録しました。');
      }
      resetForm();
      if (window.App.isPhone()) setFormOpen(false);
      await refreshList();
    } catch (err) {
      console.error(err);
      formMessage.textContent = '保存に失敗しました: ' + err.message;
      formMessage.classList.add('is-error');
    } finally {
      submitButton.disabled = false;
    }
  }

  async function handleDelete(id, name) {
    const product = allProducts.find((p) => p.id === id);
    const dependents = product ? dependentsOf(product) : [];
    if (dependents.length) {
      window.App.showToast(`「${dependents.map((p) => p.name).join('、')}」がこの商品の在庫を共有しているため削除できません。先にそちらの共有を解除するか削除してください。`, true);
      return;
    }
    const ok = window.confirm(`「${name}」を削除します。よろしいですか?`);
    if (!ok) return;
    try {
      await window.ProductDB.remove(id);
      window.App.showToast('商品を削除しました。');
      if (editingId === id) resetForm();
      await refreshList();
    } catch (err) {
      console.error(err);
      window.App.showToast('削除に失敗しました: ' + err.message, true);
    }
  }

  // ---------- Sorting (tap a column header; tap again to reverse) ----------

  const SORT_KEY = 'sales-management-product-sort';
  let sortState = { key: 'updatedAt', dir: 'desc' }; // default = previous behaviour (newest first)
  try {
    const saved = JSON.parse(localStorage.getItem(SORT_KEY) || 'null');
    if (saved && saved.key && (saved.dir === 'asc' || saved.dir === 'desc')) sortState = saved;
  } catch { /* use default */ }

  const jaCompare = (a, b) => a.localeCompare(b, 'ja', { numeric: true });
  /** Blank values always go last, whichever direction. */
  function compareText(a, b, dir) {
    if (!a !== !b) return a ? -1 : 1;
    return dir * jaCompare(a, b);
  }

  function effectiveStock(p) {
    if (!isStockManaged() && window.App?.getSoldCount) {
      return window.App.getSoldCount(p);
    }
    const source = sourceCodeOf(p) ? stockSourceOf(p) : null;
    return Number((source || p).stock) || 0;
  }

  function sortProducts(products) {
    const dir = sortState.dir === 'asc' ? 1 : -1;
    const byName = (a, b) => jaCompare(a.name || '', b.name || '');
    const cmp = {
      code: (a, b) => compareText(codeOf(a), codeOf(b), dir),
      name: (a, b) => dir * byName(a, b),
      category: (a, b) => compareText((a.category || '').trim(), (b.category || '').trim(), dir),
      price: (a, b) => dir * ((Number(a.price) || 0) - (Number(b.price) || 0)),
      stock: (a, b) => dir * (effectiveStock(a) - effectiveStock(b)),
      updatedAt: (a, b) => dir * (a.updatedAt || '').localeCompare(b.updatedAt || ''),
    }[sortState.key] || (() => 0);
    return [...products].sort((a, b) => cmp(a, b) || byName(a, b) || String(a.id).localeCompare(String(b.id)));
  }

  function syncSortSelect() {
    const value = `${sortState.key}:${sortState.dir}`;
    if (![...sortSelect.options].some((o) => o.value === value)) {
      sortSelect.insertAdjacentHTML('beforeend', `<option value="${value}">${value}</option>`);
    }
    sortSelect.value = value;
  }

  sortSelect.addEventListener('change', () => {
    const [key, dir] = sortSelect.value.split(':');
    sortState = { key, dir };
    try { localStorage.setItem(SORT_KEY, JSON.stringify(sortState)); } catch { /* ignore */ }
    renderSortHeaders();
    renderTable(filterProducts(allProducts, searchInput.value));
  });

  function renderSortHeaders() {
    syncSortSelect();
    const managed = isStockManaged();
    for (const btn of sortButtons) {
      if (btn.dataset.sort === 'stock') btn.textContent = managed ? '在庫数' : '販売数';
      const active = btn.dataset.sort === sortState.key;
      btn.classList.toggle('is-active', active);
      btn.dataset.dir = active ? sortState.dir : '';
      btn.closest('th').setAttribute('aria-sort', active ? (sortState.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    }
  }

  for (const btn of sortButtons) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.sort;
      // Text/number columns start ascending; 更新日時 starts newest-first.
      const firstDir = key === 'updatedAt' ? 'desc' : 'asc';
      sortState = sortState.key === key
        ? { key, dir: sortState.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: firstDir };
      try { localStorage.setItem(SORT_KEY, JSON.stringify(sortState)); } catch { /* ignore */ }
      renderSortHeaders();
      const visible = filterProducts(allProducts, searchInput.value);
      renderTable(visible);
    });
  }

  function filterProducts(products, query) {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => (
      (p.name || '').toLowerCase().includes(q) ||
      (p.code || '').toLowerCase().includes(q) ||
      (p.category || '').toLowerCase().includes(q)
    ));
  }

  // 開始時在庫: what the open event recorded for the product that owns the stock (see
  // js/events.js). Shared-stock products show their source's.
  function startStockCell(p, source) {
    const owner = sourceCodeOf(p) ? source : p;
    const v = owner ? window.EventsView?.startStockOf(owner.id) : null;
    return `<span class="p-start__label">開始時 </span>${v != null ? esc(v) : '<span class="muted">-</span>'}`;
  }

  function renderTable(unsorted) {
    const products = sortProducts(unsorted);
    tableBody.innerHTML = '';
    emptyState.hidden = products.length !== 0;

    const managed = isStockManaged();
    const scopeLabel = window.App?.getSoldScopeLabel ? window.App.getSoldScopeLabel() : '本日';
    const fragment = document.createDocumentFragment();
    for (const p of products) {
      const tr = document.createElement('tr');
      const source = sourceCodeOf(p) ? stockSourceOf(p) : null;
      let stockCell;
      if (managed) {
        const isLow = Number((source || p).stock) <= LOW_STOCK_THRESHOLD;
        stockCell = sourceCodeOf(p)
          ? (source
            ? `<span class="stock-badge stock-badge--shared ${isLow ? 'stock-badge--low' : ''}" title="${esc(source.name)} と在庫を共有">${esc(source.stock)}</span><span class="payment-detail">${esc(codeOf(source))} と共有</span>`
            : `<span class="stock-badge stock-badge--low">共有元なし</span><span class="payment-detail">${esc(sourceCodeOf(p))} が見つかりません</span>`)
          : `<span class="stock-badge ${isLow ? 'stock-badge--low' : ''}">${esc(p.stock)}</span>`;
      } else {
        const sold = window.App?.getSoldCount ? window.App.getSoldCount(p) : 0;
        const pausedInfo = sourceCodeOf(p)
          ? (source
            ? `${esc(codeOf(source))} と共有(登録在庫 ${esc(source.stock)}・停止中)`
            : `${esc(sourceCodeOf(p))} が見つかりません`)
          : `登録在庫: ${esc(p.stock)} (停止中)`;
        stockCell = `<span class="stock-badge stock-badge--sold" title="${esc(scopeLabel)}の販売数">${sold}</span><span class="payment-detail">${pausedInfo}</span>`;
      }

      tr.innerHTML = `
        <td class="p-code">${window.App.escapeHtml(p.code) || '-'}</td>
        <td class="name-cell p-name">${p.ageRestricted ? '<span class="age-tag age-tag--sm">年齢確認</span>' : ''}${esc(p.name)}${p.payee ? `<span class="payment-detail">精算先: ${esc(p.payee)}</span>` : ''}</td>
        <td class="p-category">${window.App.escapeHtml(p.category) || '-'}</td>
        <td class="num p-price">${window.App.formatCurrency(p.price)}</td>
        <td class="num p-stock">${stockCell}</td>
        <td class="num p-start">${startStockCell(p, source)}</td>
        <td class="p-unit">${window.App.escapeHtml(p.unit) || '-'}</td>
        <td class="p-updated">${window.App.formatDateTime(p.updatedAt)}</td>
        <td class="actions-col p-actions">
          <div class="row-actions">
            <button type="button" class="btn btn--ghost btn--sm" data-action="edit" data-id="${esc(p.id)}">編集</button>
            <button type="button" class="btn btn--danger btn--sm" data-action="delete" data-id="${esc(p.id)}">削除</button>
          </div>
        </td>
      `;
      fragment.appendChild(tr);
    }
    tableBody.appendChild(fragment);
  }

  function updateSummary(visibleProducts) {
    const totalItems = allProducts.length;
    const shown = visibleProducts.length;
    let text;
    if (isStockManaged()) {
      // Shared-stock products don't hold stock of their own — don't count it twice.
      const owners = allProducts.filter((p) => !sourceCodeOf(p) || !stockSourceOf(p));
      const totalStock = owners.reduce((sum, p) => sum + (Number(p.stock) || 0), 0);
      const totalValue = owners.reduce((sum, p) => sum + (Number(p.stock) || 0) * (Number(p.price) || 0), 0);
      text = `登録件数: ${totalItems}件 / 在庫合計: ${totalStock} / 在庫評価額: ${window.App.formatCurrency(totalValue)}`;
    } else {
      const scopeLabel = window.App?.getSoldScopeLabel ? window.App.getSoldScopeLabel() : '本日';
      const totalSold = window.App?.getSoldCount
        ? allProducts.reduce((sum, p) => sum + window.App.getSoldCount(p), 0)
        : 0;
      text = `登録件数: ${totalItems}件 / ${scopeLabel}販売合計: ${totalSold}点 (在庫管理オフ)`;
    }
    if (shown !== totalItems) {
      text = `表示中: ${shown}件 / ` + text;
    }
    summaryStats.textContent = text;
  }

  async function refreshList() {
    try {
      allProducts = await window.ProductDB.getAll();
    } catch (err) {
      console.error(err);
      window.App.showToast('データの読み込みに失敗しました。', true);
      allProducts = [];
    }
    const visible = filterProducts(allProducts, searchInput.value);
    renderTable(visible);
    updateSummary(visible);
    if (!stockSourceField.matches(':focus')) renderStockSourceOptions(stockSourceField.value);
    // Suggest payees already in use so the same person isn't typed two different ways.
    const payees = [...new Set(allProducts.map((p) => (p.payee || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));
    payeeOptions.innerHTML = payees.map((name) => `<option value="${esc(name)}"></option>`).join('');
  }

  tableBody.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id; // Firestore document id (string)
    const product = allProducts.find((p) => p.id === id);
    if (!product) return;

    if (btn.dataset.action === 'edit') {
      startEdit(product);
    } else if (btn.dataset.action === 'delete') {
      handleDelete(id, product.name);
    }
  });

  searchInput.addEventListener('input', () => {
    const visible = filterProducts(allProducts, searchInput.value);
    renderTable(visible);
    updateSummary(visible);
  });

  form.addEventListener('submit', handleSubmit);
  cancelEditButton.addEventListener('click', () => { resetForm(); if (window.App.isPhone()) setFormOpen(false); });

  function exportJSON() {
    if (allProducts.length === 0) {
      window.App.showToast('エクスポートするデータがありません。', true);
      return;
    }
    const blob = new Blob([JSON.stringify(allProducts, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    a.href = url;
    a.download = `products-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    window.App.showToast('JSONファイルをエクスポートしました。');
  }

  async function importJSON(file) {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!Array.isArray(data)) throw new Error('JSONの形式が不正です(配列である必要があります)。');

      const cleaned = data
        .filter((item) => item && typeof item === 'object' && item.name)
        .map((item) => ({
          code: item.code || '',
          name: String(item.name),
          category: item.category || '',
          price: Number(item.price) || 0,
          stock: Number.isInteger(item.stock) ? item.stock : Number(item.stock) || 0,
          unit: item.unit || '',
          note: item.note || '',
          stockSourceCode: item.stockSourceCode ? String(item.stockSourceCode).trim() : '',
          payee: item.payee ? String(item.payee).trim() : '',
          ageRestricted: item.ageRestricted === true,
          ...(item.createdAt ? { createdAt: String(item.createdAt) } : {}),
        }));

      if (cleaned.length === 0) throw new Error('インポート可能な商品データが見つかりませんでした。');

      // A product whose 商品コード already exists is overwritten with the file's values
      // (restoring a backup), instead of being added a second time. Products without a code
      // can't be matched and are always added.
      const existing = await window.ProductDB.getAll();
      const byCode = new Map(existing.filter((p) => codeOf(p)).map((p) => [codeOf(p), p]));
      const seen = new Set();
      let toAdd = 0;
      let toOverwrite = 0;
      for (const p of cleaned) {
        const code = String(p.code || '').trim();
        if (code && (byCode.has(code) || seen.has(code))) toOverwrite++;
        else toAdd++;
        if (code) seen.add(code);
      }
      if (toOverwrite > 0) {
        const ok = window.confirm(`商品をインポートします: 追加 ${toAdd}件 / 上書き ${toOverwrite}件\n同じ商品コードの商品は、在庫数も含めてファイルの内容で上書きされます。よろしいですか?`);
        if (!ok) return;
      }

      let added = 0;
      let overwritten = 0;
      for (const p of cleaned) {
        const code = String(p.code || '').trim();
        const match = code ? await window.ProductDB.findByCode(code) : undefined;
        if (match) {
          const { createdAt, ...changes } = p;
          await window.ProductDB.update(match.id, changes);
          overwritten++;
        } else {
          await window.ProductDB.add(p);
          added++;
        }
      }
      window.App.showToast(`商品をインポートしました: 追加 ${added}件 / 上書き ${overwritten}件`);
      await refreshList();
    } catch (err) {
      console.error(err);
      window.App.showToast('インポートに失敗しました: ' + err.message, true);
    }
  }

  exportButton.addEventListener('click', exportJSON);
  importInput.addEventListener('change', () => {
    const file = importInput.files && importInput.files[0];
    if (file) importJSON(file);
    importInput.value = '';
  });

  // ---------- Cloud status + live updates ----------

  const productsPanel = document.querySelector('[data-view-panel="products"]');
  const cloudBanner = document.getElementById('product-cloud-banner');
  const cloudBannerText = document.getElementById('product-cloud-banner-text');
  const cloudBannerButton = document.getElementById('product-cloud-banner-button');

  async function renderCloudBanner() {
    if (!window.ProductDB.isCloud()) {
      cloudBanner.hidden = false;
      cloudBanner.classList.add('is-warning');
      cloudBannerText.textContent = `商品のクラウド共有を使えないため、この端末の商品マスタで動作しています(${window.ProductDB.fallbackReason()})。`;
      cloudBannerButton.hidden = true;
      return;
    }
    const localOnly = await window.ProductDB.localOnlyCount();
    cloudBanner.hidden = localOnly === 0;
    cloudBanner.classList.remove('is-warning');
    cloudBannerText.textContent = localOnly
      ? `この端末には、まだクラウドに上げていない商品が${localOnly}件あります。アップロードすると同じ共有コードの端末すべてで使えます。`
      : '';
    cloudBannerButton.hidden = localOnly === 0;
  }

  cloudBannerButton.addEventListener('click', () => window.SettingsView?.uploadLocalProducts());

  let liveTimer = null;
  window.ProductDB.subscribe(() => {
    if (productsPanel.hidden) return;
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { refreshList(); renderCloudBanner(); }, 150);
  });

  function syncModeUI() {
    syncStockFieldState();
    renderSortHeaders();
    if (allProducts.length > 0) {
      const visible = filterProducts(allProducts, searchInput.value);
      renderTable(visible);
      updateSummary(visible);
    }
  }

  window.addEventListener('app-inventory-mode-change', syncModeUI);
  window.addEventListener('app-sales-counts-change', () => {
    if (!isStockManaged() && allProducts.length > 0) {
      const visible = filterProducts(allProducts, searchInput.value);
      renderTable(visible);
      updateSummary(visible);
    }
  });

  renderSortHeaders();
  window.ProductsView = { refreshList, renderCloudBanner };
  window.Router.onViewActivate('products', () => { syncStockFieldState(); renderSortHeaders(); refreshList(); renderCloudBanner(); });
})();