// Runs the static checks and every e2e test file, each in its own process, and prints a summary.
// Usage: node run.mjs [name-filter]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const filter = process.argv[2] || '';
const files = [
  path.join(here, 'static', 'service-worker.check.mjs'),
  path.join(here, 'static', 'firestore-rules.check.mjs'),
  ...fs.readdirSync(path.join(here, 'unit')).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => path.join(here, 'unit', f)),
  ...fs.readdirSync(path.join(here, 'e2e')).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => path.join(here, 'e2e', f)),
].filter((f) => path.basename(f).includes(filter));

const summary = [];
for (const file of files) {
  const name = path.relative(here, file);
  console.log(`\n=== ${name}`);
  const started = Date.now();
  const r = spawnSync(process.execPath, [file], { stdio: 'inherit', timeout: 240_000 });
  const ok = r.status === 0;
  summary.push({ name, ok, sec: ((Date.now() - started) / 1000).toFixed(1), note: r.error ? r.error.message : '' });
}
// firestore.rules の動作テスト: Firebase エミュレータを起動して rules/firestore-rules.test.mjs を流す。
// エミュレータには Java(21 以上)が必要。Java がなければ手元ではスキップ、CI(環境変数 CI)では失敗にする。
const rulesTest = path.join(here, 'rules', 'firestore-rules.test.mjs');
if (path.basename(rulesTest).includes(filter)) {
  const name = path.relative(here, rulesTest);
  console.log(`\n=== ${name} (Firebase エミュレータ)`);
  const started = Date.now();
  const hasJava = spawnSync('java', ['-version'], { stdio: 'ignore' }).status === 0;
  if (!hasJava) {
    const note = 'Java が見つからないため実行できません(JDK 21 以上をインストールすると実行されます)';
    console.log(note);
    summary.push({ name, ok: !process.env.CI, skipped: true, sec: '0.0', note });
  } else {
    const repoRoot = path.resolve(here, '..');
    const firebaseCli = path.join(here, 'node_modules', 'firebase-tools', 'lib', 'bin', 'firebase.js');
    const r = spawnSync(process.execPath, [
      firebaseCli, 'emulators:exec', '--only', 'firestore', '--project', 'demo-sales-management',
      `node "${path.relative(repoRoot, rulesTest).replaceAll('\\', '/')}"`,
    ], { cwd: repoRoot, stdio: 'inherit', timeout: 300_000 });
    summary.push({ name, ok: r.status === 0, sec: ((Date.now() - started) / 1000).toFixed(1), note: r.error ? r.error.message : '' });
  }
}

console.log('\n=== Summary');
for (const s of summary) console.log(`${s.skipped ? 'SKIP' : s.ok ? 'PASS' : 'FAIL'}  ${s.name} (${s.sec}s)${s.note ? ` ${s.note}` : ''}`);
const failed = summary.filter((s) => !s.ok).length;
console.log(failed ? `\n${failed} of ${summary.length} failed` : `\nall ${summary.length} passed`);
process.exit(failed ? 1 : 0);
