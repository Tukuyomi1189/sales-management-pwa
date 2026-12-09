// firestore.rules の静的チェック(ブラウザ・Firebase エミュレータ不要):
//  1. アプリが使うワークスペース配下のコレクションすべてに match がある
//     (ルールはコレクションを限定しているので、追加漏れがあると本番でそのデータが保存できない)
//  2. ワークスペース配下を何でも許可するワイルドカード match が残っていない
//  3. どの match も「サインイン済み」を条件にしている
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, createTest } from '../lib/harness.mjs';

const t = createTest('firestore-rules');
const read = (f) => fs.readFileSync(path.join(APP_ROOT, f), 'utf8');
const rules = read('firestore.rules');

// js/*.js の fs.collection(firestore, 'workspaces', <id>, '<name>') からコレクション名を集める
const used = new Set();
for (const f of fs.readdirSync(path.join(APP_ROOT, 'js')).filter((n) => n.endsWith('.js'))) {
  for (const m of read(`js/${f}`).matchAll(/'workspaces',\s*[^,]+,\s*'([A-Za-z0-9_-]+)'/g)) used.add(m[1]);
}
t.ok('アプリが使うコレクションが見つかる', used.size > 0, [...used]);

const matched = new Set([...rules.matchAll(/match \/workspaces\/\{[A-Za-z]+\}\/([A-Za-z0-9_-]+)\/\{[A-Za-z]+\}/g)].map((m) => m[1]));
t.eq('使っているコレクションすべてにルールがある', [...used].filter((c) => !matched.has(c)).sort(), []);

t.ok(
  'ワークスペース配下を一括で許可するワイルドカードがない',
  !/match \/workspaces\/\{[A-Za-z]+\}\/\{[A-Za-z]+\}/.test(rules),
);

const allows = [...rules.matchAll(/allow [^:]+:\s*if ([^;]+);/g)].map((m) => m[1]);
t.ok('allow がある', allows.length > 0);
t.eq('すべての allow がサインイン済みを条件にしている', allows.filter((cond) => !/signedIn\(\)/.test(cond)), []);

t.finish();
