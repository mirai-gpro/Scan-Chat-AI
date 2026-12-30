#!/usr/bin/env node
/**
 * 単品「AI疾病予防報告書」購入者の Elith 自動納品の回帰チェック。
 *
 * 実障害 2026-12-29: 単品は契約行を作らないので自動納品の母集団に 1 度も入らず、
 * 問診と健診結果がそろっても S3 に納品フォルダができなかった。**エラーは出ない。**
 *
 * 本物の `deliverReadySpecialAccounts` を、DB・S3・wellfort-site だけ差し替えて最後まで動かす。
 * 実行: npm run verify:single-purchase-delivery   (サーバも鍵も不要)
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const STUBS = {
  './supabase': `
    export const getServerSupabase = () => globalThis.T.db;
    export const getBridgeSupabase = () => globalThis.T.bridge;`,
  './s3': `
    const f = () => globalThis.T.s3;
    export const getS3Config = () => ({ bucket: 'b', region: 'r', prefix: 'src/' });
    export const isS3Configured = () => true;
    export const putFiles = async (files) => files.map((x) => { f().set(x.key, String(x.body)); return { key: x.key, bytes: 0, uri: '' }; });
    export const getObjectText = async (_c, key) => { const k = key ?? _c; if (!f().has(k)) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' }); return f().get(k); };
    export const getObjectBytes = async (...a) => new TextEncoder().encode(await getObjectText(...a));
    export const listObjects = async (...a) => { const p = a.find((x) => typeof x === 'string') ?? ''; return [...f().keys()].filter((k) => k.startsWith(p)).map((key) => ({ key, size: f().get(key).length, lastModified: new Date() })); };
    export const listKeys = async (...a) => (await listObjects(...a)).map((o) => o.key);`,
  './app-config': `
    export const refreshConfig = async () => {};
    export const cfg = (k) => globalThis.T.cfg[k] ?? '';
    export const cfgBool = () => false;
    export const setConfig = async () => {};
    export const getScanModel = () => 'x';
    export const getLiveModel = () => 'x';`,
};
const dir = resolve('node_modules/.cache/single-delivery'); mkdirSync(dir, { recursive: true });
const outfile = resolve(dir, 'bundle.mjs');
await build({
  stdin: { contents: `export * from './src/lib/elith-delivery'; export * from './src/lib/elith-entitlement';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error', packages: 'external',
  define: { 'import.meta.env': '{"ADMIN_API_KEY":"test-key"}' },
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /^\.\/(supabase|s3|app-config)$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: STUBS[a.path], loader: 'js' }));
  } }],
});
const M = await import(`${outfile}?t=${Date.now()}`);

let pass = 0; const fails = [];
const ok = (label, cond, detail = '') => { if (cond) { pass++; console.log(`  ✓ ${label}`); } else { fails.push(label); console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`); } };

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const ONE = '2a50e538-fcad-4134-8915-7983cdec05f0';
const YEAR = '333d9137-23fd-4e4d-aaf2-702f06e24613';
const PAID = '2026-12-29T03:00:00Z';
const MD = `| 検査項目 | 読み取った値 | 単位 |\n|---|---|---|\n| HbA1c | 5.4 | % |\n| AST | 22 | U/L |\n`;

const client = (tables) => {
  const from = (t) => {
    let rows = [...(tables[t] ?? [])];
    const q = new Proxy({}, { get(_, m) {
      if (m === 'then') return (res) => res(tables[`!${t}`] ? { data: null, error: { message: 'boom' } } : { data: rows, error: null });
      if (m === 'eq') return (k, v) => { rows = rows.filter((r) => r[k] === v); return q; };
      if (m === 'in') return (k, v) => { rows = rows.filter((r) => v.includes(r[k])); return q; };
      if (m === 'maybeSingle' || m === 'single') return async () => ({ data: rows[0] ?? null, error: null });
      if (m === 'upsert' || m === 'insert') return async (v) => { (tables[t] ??= []).push(v); T.writes.push(t); return { data: null, error: null }; };
      return () => q;
    } });
    return q;
  };
  return { from, schema: () => ({ from }) };
};
let T;
const LQ = `src/user/${A}/date/2026_12_29/LifestyleQuestionnaireData_date_2026_12_29_user_${A}.json`;
function setup({ purchases = [{ diagnostic_user_id: A, product_id: ONE, paid_at: PAID }], interview = true, scan = true, tables = {}, subs = [], cfg = {}, http = 200 } = {}) {
  const t = {
    test_artifacts: scan ? [{ diagnostic_user_id: A, test_type: 'health_checkup', status: 'active', test_date: '2026-06-01', scan_md: MD, sex: 'male', age_at_test: 55, imported_by: null }] : [],
    interview_completions: interview ? [{ diagnostic_user_id: A }] : [], elith_deliveries: [], ...tables };
  T = globalThis.T = { tables: t, db: client(t), bridge: client({ subscription: subs }), cfg, writes: [],
    s3: new Map(interview ? [[LQ, JSON.stringify({ format_id: 'LifestyleQuestionnaireData', client_id: A, test_date: '2026-12-29', data: { items: [{ q: 'x', a: 'y' }] } })]] : []) };
  globalThis.fetch = async (u, o) => { T.req = { u, o }; return new Response(JSON.stringify({ ok: http === 200, purchases, unlinked: 0 }), { status: http }); };
}
const run = (o = {}) => M.deliverReadySpecialAccounts({ sourcePrefix: 'src/', deliveryPrefix: '', skipDelivered: true, ...o });
const delivered = () => [...T.s3.keys()].filter((k) => k.startsWith('user/'));
const err = console.error; console.error = () => {};

console.log('\n単品購入者の自動納品\n');
setup();
let r = await run();
ok('問診と健診がそろった単品購入者に納品される', r.delivered === 1, JSON.stringify(r.results));
ok('S3 直下に検診と問診の JSON ができる',
  ['HealthCheckupData', 'LifestyleQuestionnaireData'].every((f) => delivered().some((k) => k.startsWith(`user/${A}/date/`) && k.includes(f))), JSON.stringify(delivered()));
ok('鍵は Authorization ヘッダだけ (URL に載せない)', T.req.o.headers.authorization === 'Bearer test-key' && !String(T.req.u).includes('test-key'));
ok('鍵を転送先へ送らない (redirect: error)', T.req.o.redirect === 'error');

T.tables.test_artifacts.push({ ...T.tables.test_artifacts[0], test_date: '2025-06-01' });
let n = delivered().length;
r = await run();
ok('1 回の購入で 2 回目は納品しない (別の年を足しても)', r.delivered === 0 && r.single_purchase_used === 1 && delivered().length === n, JSON.stringify(r));

globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, unlinked: 0, purchases: [
  { diagnostic_user_id: A, product_id: ONE, paid_at: PAID }, { diagnostic_user_id: A, product_id: ONE, paid_at: '2099-01-01T00:00:00Z' }] }));
r = await run();
ok('もう 1 回購入すれば、足した年が納品される', r.delivered === 1, JSON.stringify(r.results));

setup({ interview: false }); r = await run();
ok('問診が無ければ納品せず、不足を名指しする', r.delivered === 0 && /LifestyleQuestionnaireData/.test(r.results[0]?.reason), JSON.stringify(r.results));
setup({ scan: false }); r = await run();
ok('健診が無ければ納品せず、不足を名指しする', r.delivered === 0 && /HealthCheckupData/.test(r.results[0]?.reason));
setup({ purchases: [] }); r = await run();
ok('購入していない人には納品しない', r.delivered === 0 && r.results.length === 0 && delivered().length === 0);
setup({ purchases: [{ diagnostic_user_id: A, product_id: YEAR, paid_at: PAID }] }); r = await run();
ok('1 年間版は納品せず、黙らずに理由を出す', r.delivered === 0 && r.results[0]?.reason?.includes(YEAR), JSON.stringify(r.results));
setup({ http: 401 }); r = await run();
ok('購入情報を引けない回は納品せず「0 件」と区別する', r.delivered === 0 && /401/.test(r.single_purchase_error ?? ''));
setup({ tables: { '!elith_deliveries': true } }); r = await run();
ok('納品履歴を引けない回は納品しない (二重納品を防ぐ)', r.delivered === 0 && !!r.single_purchase_error);
setup({ cfg: { 'special.account_uids': `${A} # t` } }); r = await run();
ok('スペシャルアカウントは単品を買っていても自動納品しない', r.delivered === 0 && r.excluded_special === 1, JSON.stringify(r));
setup(); r = await run({ dryRun: true });
ok('dryRun は対象者を返し、S3 にも DB にも書かない', r.ready === 1 && T.s3.size === 1 && T.writes.length === 0, JSON.stringify([...T.s3.keys(), ...T.writes]));

{
  // Vercel の bot 対策 (403・Retry-After) は出し直し、鍵違いは出し直さない。
  const flaky = (times, status, headers) => { const good = globalThis.fetch; let c = 0; globalThis.fetch = async (...a) => (++c <= times ? new Response('', { status, headers }) : good(...a)); return () => c; };
  const H = { 'x-vercel-mitigated': 'challenge', 'retry-after': '0' };
  setup(); let calls = flaky(2, 403, H); r = await run();
  ok('bot 対策に 2 回当たっても、出し直して納品する', r.delivered === 1 && calls() === 3, JSON.stringify(r));
  setup(); calls = flaky(99, 403, H); r = await run();
  ok('当たり続ける回は 4 回で諦め、理由を出す', r.delivered === 0 && calls() === 4 && /bot/.test(r.single_purchase_error));
  setup(); calls = flaky(99, 401, {}); r = await run();
  ok('鍵違い (401) は出し直さない', calls() === 1);
  setup(); calls = flaky(99, 403, H); r = await run({ dryRun: true });
  ok('確認 (dryRun) では待たない', calls() === 1);
}

console.log('\n契約者との関係\n');
const SUB = [{ diagnostic_user_id: A, plan_code: 'course', status: 'active' }];
setup({ subs: SUB, cfg: { 'elith.plan_formats': 'course=HealthCheckupData|LifestyleQuestionnaireData|BloodTestData' } }); r = await run();
ok('コースの条件が引ける人は、単品の条件で先に出さない', r.delivered === 0 && /BloodTestData/.test(r.results[0]?.reason), JSON.stringify(r.results));
setup({ subs: SUB }); r = await run();
ok('コースの条件が未登録でも、買った単品は納品される', r.delivered === 1 && r.results.length === 1, JSON.stringify(r.results));
setup({ http: 500, subs: SUB, cfg: { 'elith.plan_formats': 'course=HealthCheckupData|LifestyleQuestionnaireData' } }); r = await run();
ok('購入情報が引けなくても契約者の納品は止めない', r.delivered === 1, JSON.stringify(r));
console.error = err;

console.log(`\nPASS ${pass} / FAIL ${fails.length}`);
if (fails.length) process.exit(1);
