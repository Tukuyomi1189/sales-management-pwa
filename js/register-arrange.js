/* レジ画面の「並べ替え」モード: タップで選んで移動先をタップ(iPad・スマホ向け)+ 長押しドラッグ。
 *
 * js/register.js から切り出したもの。商品ボタンの描画・並び順の保存・絞り込みはレジ画面側が
 * 持っているので、必要なものは create(ctx) の ctx で受け取る:
 *   productGrid           商品ボタンを並べる要素
 *   productById(id)       商品IDから商品
 *   tileKey(product)      並び順の保存に使うキー(code:… / id:…)
 *   saveTileOrder(keys)   並び順を保存(null で商品コード順に戻す)
 *   refreshProductsCache() 商品を読み直して並び順を反映(Promise)
 *   renderProductGrid()   商品ボタンを描き直す
 *   animate(el, kf, opt)  動きを減らす設定を考慮したアニメーション
 *   onModeChange(on)      並べ替えの開始・終了時に呼ぶ(検索・カテゴリの解除と無効化)
 * 戻り値: { isArranging(), setArranging(on), handleTileTap(tile) }
 */

(() => {
  'use strict';

  const TOUCH_DRAG_HOLD_MS = 260;
  const TOUCH_SCROLL_SLOP_PX = 10;
  const MOUSE_DRAG_SLOP_PX = 6;

  function create(ctx) {
    const { productGrid, productById, tileKey, saveTileOrder, refreshProductsCache, renderProductGrid, animate, onModeChange } = ctx;
    const $ = (id) => document.getElementById(id);
    const arrangeButton = $('tile-arrange-button');
    const arrangeBar = $('arrange-bar');
    const arrangeHint = $('arrange-hint');
    const arrangeResetButton = $('arrange-reset-button');
    const arrangeCancelButton = $('arrange-cancel-button');
    const arrangeDoneButton = $('arrange-done-button');
    const arrangeMoveControls = $('arrange-move-controls');
    const arrangeSelectedLabel = $('arrange-selected-label');

    let arranging = false;
    let selectedArrangeTile = null;
    let press = null; // { tile, pointerId, pointerType, startX, startY, clientX, clientY, active, timer }
    let autoScrollRaf = null;
    let suppressArrangeClickUntil = 0;

    function getGridTiles() {
      return [...productGrid.querySelectorAll('.product-tile')];
    }

    function syncArrangeOrderBadges() {
      const tiles = getGridTiles();
      tiles.forEach((tile, index) => {
        let badge = tile.querySelector('.product-tile__order');
        if (!arranging) {
          badge?.remove();
          return;
        }
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'product-tile__order';
          badge.setAttribute('aria-hidden', 'true');
          tile.appendChild(badge);
        }
        badge.textContent = String(index + 1);
      });
    }

    function selectArrangeTile(tile) {
      selectedArrangeTile = tile && productGrid.contains(tile) ? tile : null;
      const tiles = getGridTiles();
      for (const t of tiles) {
        const selected = t === selectedArrangeTile;
        t.classList.toggle('is-selected', selected);
        if (arranging) t.setAttribute('aria-pressed', String(selected));
        else t.removeAttribute('aria-pressed');
      }

      if (!arranging || !selectedArrangeTile) {
        if (arrangeHint) arrangeHint.textContent = '動かす商品をタップ(または長押しドラッグ)';
        if (arrangeMoveControls) arrangeMoveControls.hidden = true;
        return;
      }

      const idx = tiles.indexOf(selectedArrangeTile);
      const product = productById(selectedArrangeTile.dataset.productId);
      if (arrangeHint) arrangeHint.textContent = '移動先の商品をタップするとそこへ移動します(もう一度タップで解除)';
      if (arrangeMoveControls) arrangeMoveControls.hidden = false;
      if (arrangeSelectedLabel) arrangeSelectedLabel.textContent = `選択中(#${idx + 1}): ${product ? product.name : ''}`;

      for (const btn of arrangeMoveControls.querySelectorAll('[data-arrange-move]')) {
        const action = btn.dataset.arrangeMove;
        if (action === 'first' || action === 'prev') btn.disabled = idx <= 0;
        else if (action === 'next' || action === 'last') btn.disabled = idx >= tiles.length - 1;
      }
    }

    function moveTileRelativeTo(tile, target) {
      if (!tile || !target || tile === target) return false;
      const tiles = getGridTiles();
      const fromIdx = tiles.indexOf(tile);
      const toIdx = tiles.indexOf(target);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return false;
      if (fromIdx > toIdx) {
        productGrid.insertBefore(tile, target);
      } else {
        productGrid.insertBefore(tile, target.nextElementSibling);
      }
      syncArrangeOrderBadges();
      return true;
    }

    function moveTileToEnd(tile) {
      const tiles = getGridTiles();
      const last = tiles[tiles.length - 1];
      if (!tile || !last || tile === last) return false;
      productGrid.insertBefore(tile, last.nextElementSibling);
      syncArrangeOrderBadges();
      return true;
    }

    function handleArrangeTileTap(tile) {
      if (Date.now() < suppressArrangeClickUntil) return;
      if (!selectedArrangeTile) {
        selectArrangeTile(tile);
        return;
      }
      if (selectedArrangeTile === tile) {
        selectArrangeTile(null);
        return;
      }
      const movedTile = selectedArrangeTile;
      if (moveTileRelativeTo(movedTile, tile)) {
        animate(movedTile, [{ transform: 'scale(1.05)' }, { transform: 'scale(1)' }], { duration: 200, easing: 'ease-out' });
      }
      selectArrangeTile(null);
    }

    function moveSelectedByStep(action) {
      if (!arranging || !selectedArrangeTile) return;
      const tiles = getGridTiles();
      const idx = tiles.indexOf(selectedArrangeTile);
      if (idx === -1) return;
      let moved = false;
      if (action === 'first' && idx > 0) {
        productGrid.insertBefore(selectedArrangeTile, tiles[0]);
        moved = true;
      } else if (action === 'prev' && idx > 0) {
        productGrid.insertBefore(selectedArrangeTile, tiles[idx - 1]);
        moved = true;
      } else if (action === 'next' && idx < tiles.length - 1) {
        productGrid.insertBefore(selectedArrangeTile, tiles[idx + 1].nextElementSibling);
        moved = true;
      } else if (action === 'last' && idx < tiles.length - 1) {
        productGrid.insertBefore(selectedArrangeTile, tiles[tiles.length - 1].nextElementSibling);
        moved = true;
      }
      if (moved) {
        syncArrangeOrderBadges();
        selectArrangeTile(selectedArrangeTile);
        selectedArrangeTile.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        animate(selectedArrangeTile, [{ transform: 'scale(1.04)' }, { transform: 'scale(1)' }], { duration: 180, easing: 'ease-out' });
      }
    }

    function cancelPress() {
      if (!press) return;
      clearTimeout(press.timer);
      if (autoScrollRaf) {
        cancelAnimationFrame(autoScrollRaf);
        autoScrollRaf = null;
      }
      if (press.active) {
        press.tile.classList.remove('is-dragging');
        productGrid.classList.remove('is-dragging-active');
        suppressArrangeClickUntil = Date.now() + 350;
      }
      press = null;
    }

    function setArranging(on) {
      cancelPress();
      arranging = on;
      productGrid.classList.toggle('is-arranging', on);
      arrangeBar.hidden = !on;
      arrangeButton.hidden = on;
      // 並べ替え中は全商品を表示する(検索・カテゴリを解除して無効化)のはレジ画面側の仕事
      onModeChange(on);
      syncArrangeOrderBadges();
      selectArrangeTile(null);
    }

    function currentTileOrder() {
      return getGridTiles()
        .map((t) => productById(t.dataset.productId))
        .filter(Boolean)
        .map(tileKey);
    }

    arrangeButton.addEventListener('click', () => setArranging(true));

    arrangeDoneButton.addEventListener('click', async () => {
      saveTileOrder(currentTileOrder());
      setArranging(false);
      await refreshProductsCache();
      renderProductGrid();
      window.App.showToast('ボタンの並びを保存しました。');
    });

    arrangeCancelButton.addEventListener('click', () => {
      setArranging(false);
      renderProductGrid();
      window.App.showToast('並べ替えをキャンセルしました。');
    });

    arrangeResetButton.addEventListener('click', async () => {
      saveTileOrder(null);
      await refreshProductsCache();
      renderProductGrid();
      if (arranging) {
        syncArrangeOrderBadges();
        selectArrangeTile(null);
      }
      window.App.showToast('商品コード順に戻しました。');
    });

    arrangeMoveControls.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-arrange-move]');
      if (!btn) return;
      moveSelectedByStep(btn.dataset.arrangeMove);
    });

    function tileUnderPointer(x, y) {
      if (!press) return null;
      for (const el of document.elementsFromPoint(x, y)) {
        const tile = el.closest?.('.product-tile');
        if (tile && tile !== press.tile && productGrid.contains(tile)) return tile;
      }
      return null;
    }

    function updateDragTarget(x, y) {
      if (!press?.active) return;
      const target = tileUnderPointer(x, y);
      if (target) {
        moveTileRelativeTo(press.tile, target);
        return;
      }
      const tiles = getGridTiles();
      const last = tiles[tiles.length - 1];
      if (last && last !== press.tile) {
        const r = last.getBoundingClientRect();
        if (y > r.bottom || (y >= r.top && x > r.right)) {
          moveTileToEnd(press.tile);
        }
      }
    }

    function runAutoScroll() {
      autoScrollRaf = null;
      if (!press?.active) return;
      const box = productGrid.getBoundingClientRect();
      const edge = 56;
      let delta = 0;
      if (press.clientY < box.top + edge) {
        delta = -Math.max(4, Math.round(((box.top + edge - press.clientY) / edge) * 14));
      } else if (press.clientY > box.bottom - edge) {
        delta = Math.max(4, Math.round(((press.clientY - (box.bottom - edge)) / edge) * 14));
      }
      if (delta !== 0) {
        const prev = productGrid.scrollTop;
        productGrid.scrollTop += delta;
        if (productGrid.scrollTop !== prev) updateDragTarget(press.clientX, press.clientY);
      }
      autoScrollRaf = requestAnimationFrame(runAutoScroll);
    }

    function activateDrag() {
      if (!press || press.active || !arranging) return;
      press.active = true;
      selectArrangeTile(null);
      press.tile.classList.add('is-dragging');
      productGrid.classList.add('is-dragging-active');
      press.tile.setPointerCapture?.(press.pointerId);
      navigator.vibrate?.(15);
      if (!autoScrollRaf) autoScrollRaf = requestAnimationFrame(runAutoScroll);
    }

    productGrid.addEventListener('pointerdown', (event) => {
      if (!arranging) return;
      const tile = event.target.closest('.product-tile');
      if (!tile || (event.pointerType === 'mouse' && event.button !== 0)) return;
      cancelPress();
      press = {
        tile,
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        startX: event.clientX,
        startY: event.clientY,
        clientX: event.clientX,
        clientY: event.clientY,
        active: false,
        timer: null,
      };
      if (event.pointerType !== 'mouse') {
        press.timer = setTimeout(activateDrag, TOUCH_DRAG_HOLD_MS);
      }
    });

    productGrid.addEventListener('pointermove', (event) => {
      if (!press || event.pointerId !== press.pointerId) return;
      press.clientX = event.clientX;
      press.clientY = event.clientY;
      if (!press.active) {
        const dist = Math.hypot(event.clientX - press.startX, event.clientY - press.startY);
        if (press.pointerType !== 'mouse') {
          if (dist > TOUCH_SCROLL_SLOP_PX) cancelPress();
        } else if (dist > MOUSE_DRAG_SLOP_PX) {
          activateDrag();
        }
        return;
      }
      event.preventDefault();
      updateDragTarget(event.clientX, event.clientY);
    });

    function endDrag(event) {
      if (!press || (event && event.pointerId !== press.pointerId)) return;
      cancelPress();
    }
    // Prevent the browser from hijacking an active long-press drag into a scroll gesture
    // (CSS touch-action is latched at touchstart, so non-passive touchmove is needed once held).
    productGrid.addEventListener('touchmove', (event) => {
      if (press?.active) event.preventDefault();
    }, { passive: false });
    productGrid.addEventListener('pointerup', endDrag);
    productGrid.addEventListener('pointercancel', endDrag);

    return {
      isArranging: () => arranging,
      setArranging,
      handleTileTap: handleArrangeTileTap,
    };
  }

  window.RegisterArrange = { create };
})();
