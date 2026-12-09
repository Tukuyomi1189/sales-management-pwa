// firestore.rules の動作テスト(Firebase エミュレータ上で実際に読み書きする)。
// tests/run.mjs から `firebase emulators:exec` 経由で実行される(Java 21 以上が必要)。
// 単体で動かすとき(リポジトリのルートで):
//   npx --prefix tests firebase emulators:exec --only firestore --project demo-sales-management "node tests/rules/firestore-rules.test.mjs"
//
// 確認していること:
//  1. アプリが実際に書く形の売上・商品・イベントは、作成・部分更新・increment・削除とも通る
//  2. JSON インポートで型が揃わないフィールド(数値の商品コード・数値のメモなど)があっても通る
//  3. ルール導入前に書かれたデータ(旧フィールド付き)も更新できる
//  4. 未ログイン・想定外のコレクション・必須フィールドの欠落や型違い・上限超えは拒否される
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, getDoc, getDocs, deleteDoc, collection, increment, setLogLevel } from 'firebase/firestore';
import { createTest } from '../lib/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const t = createTest('firestore-rules (emulator)');
setLogLevel('error'); // 拒否されたときの警告ログで出力が埋まらないように

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('FIRESTORE_EMULATOR_HOST がありません。firebase emulators:exec 経由で実行してください(tests/run.mjs 参照)。');
  process.exit(1);
}

const env = await initializeTestEnvironment({
  projectId: 'demo-sales-management',
  // RULES_FILE で別のルールを指定できる(古いルールでテストが失敗するかの確認用)
  firestore: { rules: fs.readFileSync(process.env.RULES_FILE || path.join(here, '..', '..', 'firestore.rules'), 'utf8') },
});

const WS = 'ABCD2345';
const now = '2026-12-10T03:00:00.000Z';
const signedIn = env.authenticatedContext('anon-user-1').firestore();
const anonymous = env.unauthenticatedContext().firestore();
const ref = (db, ...p) => doc(db, 'workspaces', WS, ...p);

/** 許可されるべき操作 */
async function allowed(label, run) {
  try {
    await run();
    t.ok(label, true);
  } catch (err) {
    t.ok(label, false, `拒否された: ${err.code || err.message}`);
  }
}

/** 拒否されるべき操作(permission-denied で失敗すること。別の理由の失敗は NG) */
async function denied(label, run) {
  try {
    await run();
    t.ok(label, false, '許可されてしまった');
  } catch (err) {
    t.ok(label, err.code === 'permission-denied', `permission-denied 以外で失敗: ${err.code || err.message}`);
  }
}

/** ルールを通さずにデータを置く(ルール導入前から本番にあるデータの再現) */
const seed = (p, data) => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'workspaces', WS, ...p), data));

// ---------- アプリが書く形のデータ ----------
// over で undefined を渡したフィールドは取り除く(= そのフィールドがないデータ。SDK は undefined の値を書けない)
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const item = (over = {}) => ({ productId: 'prod1', productCode: 'P-001', productName: '新刊 A5本', unit: '冊', payee: 'Aさん', unitPrice: 1000, quantity: 2, ...over });
// SalesDB.add
const sale = (over = {}) => clean({
  note: '', items: [item()], payment: { method: 'cash', received: 2000, change: 0 }, stockManaged: true,
  eventId: 'event1', date: '2026-12-10', totalAmount: 2000, createdAt: now, updatedAt: now, ...over,
});
// 商品マスタのフォーム(js/products.js)→ ProductDB.add
const product = (over = {}) => clean({
  code: 'P-001', name: '新刊 A5本', category: '頒布物', price: 1000, stock: 30, unit: '冊', note: '',
  stockSourceCode: '', payee: 'Aさん', ageRestricted: false, createdAt: now, updatedAt: now, ...over,
});
// EventDB.start
const event = (over = {}) => clean({
  name: 'コミティア150', startDate: '2026-12-10', endDate: '2026-12-10', startedAt: now, closedAt: null,
  startStock: { prod1: 30, prod2: 10 }, endStock: null, createdAt: now, updatedAt: now, ...over,
});

await env.clearFirestore();

// ===== 1. 通常の操作 =====
await allowed('売上: 登録(SalesDB.add)', () => setDoc(ref(signedIn, 'sales', 's1'), sale()));
await allowed('売上: 読み取り(1件・一覧)', async () => { await getDoc(ref(signedIn, 'sales', 's1')); await getDocs(collection(signedIn, 'workspaces', WS, 'sales')); });
await allowed('売上: 編集(SalesDB.update の部分更新)', () => updateDoc(ref(signedIn, 'sales', 's1'), {
  note: '修正', items: [item({ quantity: 3 })], totalAmount: 3000, payment: { method: 'cash' }, updatedAt: now,
}));
await allowed('売上: 在庫を管理しないモード(stockManaged: false・eventId なし)', () => setDoc(ref(signedIn, 'sales', 's2'), sale({ stockManaged: false, eventId: undefined })));
await allowed('売上: 削除', () => deleteDoc(ref(signedIn, 'sales', 's2')));
await allowed('売上: 明細500件(上限ちょうど)', () => setDoc(ref(signedIn, 'sales', 's500'), sale({ items: Array.from({ length: 500 }, () => item()), totalAmount: 1000000 })));

await allowed('商品: 登録(ProductDB.add)', () => setDoc(ref(signedIn, 'products', 'prod1'), product()));
await allowed('商品: 編集(ProductDB.update の部分更新)', () => updateDoc(ref(signedIn, 'products', 'prod1'), { name: '新刊 A5本(改)', price: 1200, updatedAt: now }));
await allowed('商品: 会計での在庫の増減(increment)', () => updateDoc(ref(signedIn, 'products', 'prod1'), { stock: increment(-2) }));
await allowed('商品: 在庫がマイナスになっても通る', () => updateDoc(ref(signedIn, 'products', 'prod1'), { stock: increment(-100) }));
await allowed('商品: 在庫を共有する商品(無償版)', () => setDoc(ref(signedIn, 'products', 'prod1f'), product({ code: 'P-001F', name: '新刊 A5本(無償)', price: 0, stock: 0, stockSourceCode: 'P-001' })));
await allowed('商品: 削除', () => deleteDoc(ref(signedIn, 'products', 'prod1f')));

await allowed('イベント: 開始(EventDB.start)', () => setDoc(ref(signedIn, 'events', 'event1'), event()));
await allowed('イベント: 締め(部分更新)', () => updateDoc(ref(signedIn, 'events', 'event1'), { closedAt: now, endStock: { prod1: 20, prod2: 8 }, updatedAt: now }));
await allowed('イベント: 在庫を管理しないモードで開始', () => setDoc(ref(signedIn, 'events', 'event2'), event({ inventoryMode: 'count_only', startStock: null })));
await allowed('イベント: 過去のイベントを登録(EventDB.addPast)', () => setDoc(ref(signedIn, 'events', 'past1'), {
  name: '冬の即売会', startDate: '2025-12-30', endDate: '2025-12-31', startedAt: null, closedAt: now, startStock: null, endStock: null, past: true, createdAt: now, updatedAt: now,
}));
await allowed('イベント: 名前・日付の変更', () => updateDoc(ref(signedIn, 'events', 'past1'), { name: '冬の即売会(2日間)', startDate: '2025-12-30', endDate: '2025-12-31', updatedAt: now }));
await allowed('イベント: 削除', () => deleteDoc(ref(signedIn, 'events', 'event2')));

// ===== 2. JSON インポートで型が揃わないデータ =====
await allowed('売上インポート: メモ・登録日時が数値でも通る', () => setDoc(ref(signedIn, 'sales', 'imp1'), sale({ note: 12345, createdAt: 1765335600000, updatedAt: 1765335600000 })));
await allowed('商品インポート: 商品コードが数値でも通る', () => setDoc(ref(signedIn, 'products', 'imp1'), product({ code: 1001 })));
await allowed('商品インポート: 数値コードの商品でも会計で在庫が動く', () => updateDoc(ref(signedIn, 'products', 'imp1'), { stock: increment(-1) }));

// ===== 3. ルール導入前から本番にあるデータ =====
await seed(['sales', 'legacy1'], { customerId: 3, customerName: '〇〇書店', note: 'old', items: [{ productId: 12, productName: '既刊', unitPrice: 500, quantity: 1 }], date: '2025-05-01', totalAmount: 500, createdAt: '2025-05-01T01:00:00.000Z', updatedAt: '2025-05-01T01:00:00.000Z' });
await allowed('旧データ: 顧客の記録が残る古い売上を編集できる', () => updateDoc(ref(signedIn, 'sales', 'legacy1'), { note: '修正', items: [{ productId: 12, productName: '既刊', unitPrice: 500, quantity: 2 }], totalAmount: 1000, updatedAt: now }));
await seed(['products', '12'], { code: 'P-012', name: '既刊', category: '', price: 500, stock: 5, unit: '', note: '', createdAt: '2025-05-01T00:00:00.000Z', updatedAt: '2025-05-01T00:00:00.000Z' });
await allowed('旧データ: ローカルからアップロードした商品(数値ID)の在庫を動かせる', () => updateDoc(ref(signedIn, 'products', '12'), { stock: increment(-1) }));
await allowed('旧データ: 中身から決めたIDでの旧ローカル売上のアップロード(上書き)', async () => {
  await setDoc(ref(signedIn, 'sales', 'legacy-0123456789abcdef0123456789abcdef'), sale({ eventId: undefined }));
  await setDoc(ref(signedIn, 'sales', 'legacy-0123456789abcdef0123456789abcdef'), sale({ eventId: undefined }));
});

// ===== 4. 拒否されるべき操作 =====
await denied('未ログイン: 売上を読めない', () => getDoc(ref(anonymous, 'sales', 's1')));
await denied('未ログイン: 売上を書けない', () => setDoc(ref(anonymous, 'sales', 'x'), sale()));
await denied('未ログイン: 商品の在庫を動かせない', () => updateDoc(ref(anonymous, 'products', 'prod1'), { stock: increment(-1) }));
await denied('未ログイン: 削除できない', () => deleteDoc(ref(anonymous, 'events', 'event1')));

await denied('想定外のコレクション: 書けない', () => setDoc(ref(signedIn, 'customers', 'c1'), { name: '〇〇書店' }));
await denied('想定外のコレクション: 読めない', () => getDocs(collection(signedIn, 'workspaces', WS, 'secrets')));
await denied('ワークスペースのドキュメント自体: 書けない', () => setDoc(doc(signedIn, 'workspaces', WS), { anything: true }));
await denied('ワークスペースの外: 書けない', () => setDoc(doc(signedIn, 'other', 'x'), { a: 1 }));
await denied('サブコレクションの下: 書けない', () => setDoc(ref(signedIn, 'sales', 's1', 'extra', 'x'), { a: 1 }));

await denied('売上: items が配列でない', () => setDoc(ref(signedIn, 'sales', 'bad1'), sale({ items: 'oops' })));
await denied('売上: items がない', () => setDoc(ref(signedIn, 'sales', 'bad2'), sale({ items: undefined })));
await denied('売上: totalAmount が文字列', () => setDoc(ref(signedIn, 'sales', 'bad3'), sale({ totalAmount: '2000' })));
await denied('売上: date がない', () => setDoc(ref(signedIn, 'sales', 'bad4'), sale({ date: undefined })));
await denied('売上: date が長すぎる', () => setDoc(ref(signedIn, 'sales', 'bad5'), sale({ date: 'x'.repeat(21) })));
await denied('売上: 明細501件', () => setDoc(ref(signedIn, 'sales', 'bad6'), sale({ items: Array.from({ length: 501 }, () => item()) })));
await denied('売上: フィールド41個', () => setDoc(ref(signedIn, 'sales', 'bad7'), sale(Object.fromEntries(Array.from({ length: 41 - Object.keys(sale()).length }, (_, i) => [`extra${i}`, i])))));
await denied('売上: 編集で items を壊す', () => updateDoc(ref(signedIn, 'sales', 's1'), { items: null }));

await denied('商品: 名前がない', () => setDoc(ref(signedIn, 'products', 'bad1'), product({ name: undefined })));
await denied('商品: 名前が数値', () => setDoc(ref(signedIn, 'products', 'bad2'), product({ name: 123 })));
await denied('商品: 名前が501文字', () => setDoc(ref(signedIn, 'products', 'bad3'), product({ name: 'あ'.repeat(501) })));
await denied('商品: 単価が文字列', () => setDoc(ref(signedIn, 'products', 'bad4'), product({ price: '1000' })));
await denied('商品: 在庫を文字列で上書き', () => updateDoc(ref(signedIn, 'products', 'prod1'), { stock: '30' }));

await denied('イベント: 名前がない', () => setDoc(ref(signedIn, 'events', 'bad1'), event({ name: undefined })));
await denied('イベント: 開始日がない', () => setDoc(ref(signedIn, 'events', 'bad2'), event({ startDate: undefined })));
await denied('イベント: 開始日が数値', () => setDoc(ref(signedIn, 'events', 'bad3'), event({ startDate: 20261210 })));

await env.cleanup();
t.finish();
setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref?.();
