/* 表示の設定(色・角の形・影・明るさ)。端末ごとに localStorage へ保存する。
   <head> で同期的に読み込み、画面を描く前に <html> の属性と CSS 変数を設定して、
   一瞬だけ別の見た目が出るのを防ぐ。設定画面の操作は js/settings.js が担当する。 */

(() => {
  'use strict';

  const STORAGE_KEY = 'sales-management-display';

  // 強調色。light はライト表示、dark はダーク表示で使う色(暗い背景で読める明るさにしてある)。
  const ACCENTS = {
    navy: { label: '紺', light: '#2b4c7e', dark: '#8aa9d6' },
    blue: { label: '青', light: '#2f6fed', dark: '#5b8cf9' },
    green: { label: '緑', light: '#2e7d5b', dark: '#5fbf8f' },
    brown: { label: '茶', light: '#8a5a2b', dark: '#d2a06c' },
    ink: { label: '墨', light: '#3a3f47', dark: '#c3c8d0' },
  };
  const SHAPES = ['square', 'soft', 'round'];
  const SCHEMES = ['auto', 'light', 'dark'];

  // テーマ = 色・角の形・影の組み合わせ。明るさはテーマに含めない。
  const PRESETS = {
    simple: { label: 'シンプル', accent: 'navy', shape: 'square', shadow: false },
    classic: { label: '従来', accent: 'blue', shape: 'round', shadow: true },
    soft: { label: 'やわらか', accent: 'green', shape: 'soft', shadow: true },
  };
  const DEFAULTS = { accent: 'navy', customColor: '#2b4c7e', shape: 'square', shadow: false, scheme: 'auto' };

  const HEX = /^#[0-9a-f]{6}$/i;
  const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function sanitize(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      accent: s.accent === 'custom' || Object.prototype.hasOwnProperty.call(ACCENTS, s.accent) ? s.accent : DEFAULTS.accent,
      customColor: typeof s.customColor === 'string' && HEX.test(s.customColor) ? s.customColor.toLowerCase() : DEFAULTS.customColor,
      shape: SHAPES.includes(s.shape) ? s.shape : DEFAULTS.shape,
      shadow: typeof s.shadow === 'boolean' ? s.shadow : DEFAULTS.shadow,
      scheme: SCHEMES.includes(s.scheme) ? s.scheme : DEFAULTS.scheme,
    };
  }

  function load() {
    try {
      return sanitize(JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'));
    } catch (e) {
      return sanitize(null);
    }
  }

  let current = load();

  // ---------- 色の計算(WCAG の相対輝度とコントラスト比) ----------

  function toRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function toHex(rgb) {
    return '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  }
  function luminance(hex) {
    const [r, g, b] = toRgb(hex).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function contrast(a, b) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }
  function mix(hex, target, ratio) {
    const a = toRgb(hex);
    const b = toRgb(target);
    return toHex(a.map((v, i) => v + (b[i] - v) * ratio));
  }

  // 好きな色を選んだとき、背景(ライトは白、ダークは濃い灰色)に対して文字や枠として読める濃さまで寄せる。
  function readableOn(hex, background) {
    const toward = luminance(background) > 0.5 ? '#000000' : '#ffffff';
    let color = hex;
    for (let i = 1; contrast(color, background) < 3 && i <= 10; i++) color = mix(hex, toward, i * 0.08);
    return color;
  }

  function resolveScheme(scheme = current.scheme) {
    if (scheme === 'light' || scheme === 'dark') return scheme;
    return darkQuery && darkQuery.matches ? 'dark' : 'light';
  }

  function resolveAccent(settings, scheme) {
    if (settings.accent !== 'custom') return ACCENTS[settings.accent][scheme];
    return readableOn(settings.customColor, scheme === 'dark' ? '#1b1e23' : '#ffffff');
  }

  // 強調色の上に載せる文字色。白で読めるなら白、読めなければ黒に近い色。
  function textOn(hex) {
    return contrast(hex, '#ffffff') >= 3 ? '#ffffff' : '#111111';
  }

  function apply() {
    const root = document.documentElement;
    const scheme = resolveScheme();
    const accent = resolveAccent(current, scheme);
    root.dataset.scheme = scheme;
    root.dataset.shape = current.shape;
    root.dataset.depth = current.shadow ? 'shadow' : 'flat';
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-contrast', textOn(accent));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', accent);
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    } catch (e) {
      /* 保存できなくても、この画面の表示だけは切り替える */
    }
  }

  function notify() {
    window.dispatchEvent(new CustomEvent('display-settings-change', { detail: { ...current } }));
  }

  function set(patch) {
    current = sanitize({ ...current, ...patch });
    save();
    apply();
    notify();
    return { ...current };
  }

  // 今の設定と同じ組み合わせのテーマ名。どれにも当てはまらなければ null(個別に調整した状態)。
  function matchingPreset(settings = current) {
    for (const [name, p] of Object.entries(PRESETS)) {
      if (settings.accent === p.accent && settings.shape === p.shape && settings.shadow === p.shadow) return name;
    }
    return null;
  }

  if (darkQuery) {
    const onChange = () => {
      if (current.scheme === 'auto') {
        apply();
        notify();
      }
    };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onChange);
    else if (darkQuery.addListener) darkQuery.addListener(onChange);
  }

  // 別のタブで設定を変えたら、このタブにも反映する
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    current = load();
    apply();
    notify();
  });

  apply();

  window.DisplaySettings = {
    ACCENTS,
    PRESETS,
    get: () => ({ ...current }),
    set,
    applyPreset(name) {
      const p = PRESETS[name];
      return p ? set({ accent: p.accent, shape: p.shape, shadow: p.shadow }) : { ...current };
    },
    reset: () => set({ ...DEFAULTS }),
    matchingPreset,
    resolveScheme: () => resolveScheme(),
    accentFor: (name) => resolveAccent({ ...current, accent: name }, resolveScheme()),
  };
})();
