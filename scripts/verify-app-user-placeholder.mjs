#!/usr/bin/env node
/**
 * verify:app-user-placeholder — 本人のサインイン前に管理者がデータを入れるとき、
 * `diagnosis.app_users` の行を先に用意すること (2026-12-05・実障害の再発防止)。
 *
 * 実障害: スペシャルアカウント (サインイン前) へ健診を登録すると
 *   `test_artifacts_diagnostic_user_id_fkey` 違反で必ず落ちた (`app_users` の行が無い)。
 *
 * 守るもの:
 *   ① 入れるのは `diagnostic_user_id` 1 列だけ・既存行は上書きしない (`ignoreDuplicates`)
 *      → 本人が後でサインインしたとき、同じ行へ認証が紐付く (認証列を壊さない)
 *   ② 失敗を成功に見せない (例外も error も ok:false)
 *   ③ 追加検査の登録 (`finalize`) は、対象者がスペシャルアカウントであることを確かめた後・
 *      `test_artifacts` を書く前に行を用意する
 *   ④ 問診の取り込みは、スペシャルアカウントのときだけ・dryRun の後・完了記録の前に用意する
 *      (任意の ID に行を作れる口にしない)
 */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const out = 'node_modules/.cache/verify-app-user-placeholder.mjs';
execSync(
  `npx esbuild src/lib/app-user-placeholder.ts --bundle --packages=external --platform=node --format=esm --log-level=error --outfile=${out}`,
  { stdio: 'inherit' },
);
const m = await import(`../${out}`);

let pass = 0;
const fails = [];
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${label}${extra ? '  — ' + extra : ''}`); }
  else { fails.push(label); console.log(`FAIL  ${label}${extra ? '  — ' + extra : ''}`); }
};

const stub = (result) => {
  const calls = [];
  return {
    calls,
    schema: (s) => ({
      from: (t) => ({
        upsert: (row, opts) => {
          calls.push({ s, t, row, opts });
          if (result === 'throw') throw new Error('boom');
          return Promise.resolve({ error: result });
        },
      }),
    }),
  };
};
const UID = '00000000-0000-4000-8000-000000000001';

console.log('① 入れる中身');
{
  const sb = stub(null);
  const r = await m.ensureAppUserRow(sb, UID);
  const c = sb.calls[0];
  ok(r.ok === true, '成功なら ok');
  ok(c?.s === 'diagnosis' && c?.t === 'app_users', 'diagnosis.app_users に書く');
  ok(JSON.stringify(c?.row) === JSON.stringify({ diagnostic_user_id: UID }), '入れるのは diagnostic_user_id 1 列だけ (認証の列を書かない)');
  ok(c?.opts?.onConflict === 'diagnostic_user_id' && c?.opts?.ignoreDuplicates === true, '既存行は上書きしない (ignoreDuplicates)');
}

console.log('② 失敗を成功に見せない');
{
  const r1 = await m.ensureAppUserRow(stub({ message: 'denied' }), UID);
  ok(r1.ok === false && r1.detail === 'denied', 'error が返れば ok:false');
  const r2 = await m.ensureAppUserRow(stub('throw'), UID);
  ok(r2.ok === false && /boom/.test(r2.detail), '例外でも ok:false (投げない)');
}

const body = (f) => {
  const s = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    .replace(/^import[\s\S]*?from\s+'[^']+';\s*$/gm, '');
  return s.slice(s.indexOf('export const POST'));
};

console.log('③ 追加検査の登録');
{
  const s = body('src/pages/api/admin/special-additional-tests/finalize.ts');
  const at = (x) => s.indexOf(x);
  ok(at('ensureAppUserRow(') > 0, '行を用意する');
  ok(at('checkAdditionalTarget(') > 0 && at('checkAdditionalTarget(') < at('ensureAppUserRow('), '対象者がスペシャルアカウントだと確かめた後');
  ok(at('ensureAppUserRow(') < at('saveAdditionalArtifact('), 'test_artifacts を書く前');
  ok(at("'exclusion_not_found'") < at('ensureAppUserRow(') && at("'original_conflict'") < at('ensureAppUserRow('),
    '入力の検査・原本の衝突で止まる回には作らない');
  ok(/if \(!appUser\.ok\) return json\(\{ ok: false, error: 'app_user_failed'/.test(s), '作れなければ止める');
}

console.log('④ 問診の取り込み');
{
  const s = body('src/pages/api/admin/interview-import.ts');
  const at = (x) => s.indexOf(x);
  ok(/if \(isSpecialAccount\(uid\)\) \{[\s\S]*?ensureAppUserRow\(sb, uid\)/.test(s), 'スペシャルアカウントのときだけ作る');
  ok(at('body.dryRun === true') < at('ensureAppUserRow('), '確認 (dryRun) では作らない');
  ok(at('ensureAppUserRow(') < at('recordInterviewCompletion('), '完了記録より前');
  ok(/if \(!appUser\.ok\) return json\(\{ ok: false, error: 'app_user_failed'/.test(s), '作れなければ止める');
}
ok(readFileSync('.github/workflows/ci.yml', 'utf8').includes('npm run verify:app-user-placeholder'), 'CI に入っている');

console.log(`\n${fails.length === 0 ? '✅' : '❌'} verify:app-user-placeholder — ${pass} / ${pass + fails.length}`);
if (fails.length) {
  console.log('\n落ちた検査:');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
