#!/usr/bin/env node
/**
 * **捏造ゲート G5「未実施トークン除外」の検査。** サーバも鍵もブラウザも要らない。
 *
 * 正本: `docs/scan/修正仕様書_捏造ゲート.md`
 *
 * 【なぜ要るか — 2026-12 の実害】
 * 検査票には「値」の欄に結果ではなく**実施状況**が印字される様式がある
 * (健康院クリニック「基本血液セット」の今回列 = `ｷｬﾝｾﾙ`)。これは測定値ではないのに
 * `sanitizeMeasurementsForDelivery` を素通りして納品 JSON に載っていた。
 *
 * しかも**同じ PDF でも run ごとに空で返ったり `キャンセル` で返ったりする**
 * (実測: 同一 PDF の 2 run で 3 件 ⇔ 19 件 = 納品行数が 90 ⇔ 106 で揺れる)。
 * **目視では「どちらも読めている」ようにしか見えない**ので、実際に関数を動かして数える。
 *
 * 【この検査が守る線】
 *   ① 既定 off では**1 行も挙動が変わらない**
 *   ② on にしても**数値のある行は 1 つも落ちない**(結果を消さない)
 *   ③ 落ちた行は**黙って消えず** anomalies に理由つきで載る
 *   ④ **完全一致のみ**。片側しきい値 (`3.0未満`) や定性 `(-)` を巻き込まない
 *   ⑤ on にすると **run ごとの揺れが消える**(2 run が同じ納品になる)
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';

const CACHE = 'node_modules/.cache';
mkdirSync(CACHE, { recursive: true });

let pass = 0;
const fails = [];
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${label}${extra ? '  — ' + extra : ''}`); }
  else { fails.push(label); console.log(`FAIL  ${label}${extra ? '  — ' + extra : ''}`); }
};

/* ── app_config を差し替える (DB も TTL も要らない) ───────────────── */
writeFileSync(`${CACHE}/fg-config-stub.mjs`, `let on = {};
export function __setGates(g) { on = g || {}; }
export function cfg(k) { return String(on[k] ?? ''); }
export function cfgBool(k) { return on[k] === true || on[k] === 'on'; }
export function refreshConfig() { return Promise.resolve(); }
export function configCatalog() { return []; }
export function setConfig() { return Promise.resolve({ ok: true }); }
`);
writeFileSync(`${CACHE}/fg-gemini-stub.mjs`, `export const MODELS = { scan: 'stub', liveChat: 'stub' };
export function callGemini() { return Promise.reject(new Error('gemini is not used in this test')); }
export function extractText() { return ''; }
export function stripJsonCodeFence(s) { return s; }
export function getGeminiApiKey() { return null; }
`);

const stubPlugin = {
  name: 'stub',
  setup(b) {
    const ours = (a) => a.importer.includes('/src/');
    const rel = (n) => new RegExp('^\\.{1,2}/(?:.*/)?' + n + '$');
    const sub = (n, to) => b.onResolve({ filter: rel(n) }, (a) => (ours(a) ? { path: to, external: true } : undefined));
    sub('app-config', './fg-config-stub.mjs');
    sub('gemini', './fg-gemini-stub.mjs');
  },
};
await build({
  entryPoints: ['src/lib/elith-export.ts'], bundle: true, platform: 'node', format: 'esm',
  logLevel: 'error', define: { 'import.meta.env': '{}' }, outfile: `${CACHE}/fg-export.mjs`, plugins: [stubPlugin],
});
const EX = await import(`../${CACHE}/fg-export.mjs`);
const CFG = await import(`../${CACHE}/fg-config-stub.mjs`);
const gates = (g) => CFG.__setGates(g);
const m = (name, value, unit = null, ref_low = null, ref_high = null) => ({ name, value, unit, ref_low, ref_high });

/*
 * 【検体】実データの様式を**構造だけ**写したもの (実在の人の全パネルは置かない)。
 * 同じ 1 枚の検査票を 2 回読んだときの実測の揺れを再現する:
 *   run A … 未実施の行が空 `-` で返る
 *   run B … 同じ行が `キャンセル` で返る   ← 実測 2026-12
 */
const COMMON = [
  m('白血球', '5800', '/μL', '3900', '9800'),
  m('クレアチニン', '1.07 ↑', 'mg/dL', '0.61', '1.04'),
  m('HbA1c', '5.5', '%', '4.6', '6.2'),
  m('HBs抗体', '3.0 >', 'mIU/mL', null, '10.0'),   // 片側しきい値の実結果
  m('HBs抗体判定', '(-)'),                          // 定性の実結果
  m('G6PD', '(+)'),
];
const UNPERFORMED = ['尿中アルブミン値', 'クレアチニン濃度', 'pH', '蛋白', '潜血', '便中ヘモグロビン（1日目）'];
const runA = [...COMMON, ...UNPERFORMED.map((n) => m(n, '-'))];
const runB = [...COMMON, ...UNPERFORMED.map((n) => m(n, 'キャンセル'))];

/* ══════════════════════════════════════════════════════════════════
   ① 既定 off では挙動が 1 行も変わらない
   ══════════════════════════════════════════════════════════════════ */
console.log('\n① 既定 off (挙動不変)');
{
  gates({});
  const a = EX.sanitizeMeasurementsForDelivery(runA);
  const b = EX.sanitizeMeasurementsForDelivery(runB);
  ok(a.kept.length === COMMON.length, `run A: 空の行は従来どおり落ちる (${a.kept.length} 行)`);
  ok(b.kept.length === COMMON.length + UNPERFORMED.length,
    `**run B: 「キャンセル」が ${UNPERFORMED.length} 件そのまま納品に載る** = これが実害`,
    `${b.kept.length} 行`);
  ok(b.kept.length !== a.kept.length,
    `**同じ検査票なのに run で納品行数が違う** (${a.kept.length} ⇔ ${b.kept.length})`);
  ok(b.anomalies.length === 0, '   off のとき anomalies も増えない');
}

/* ══════════════════════════════════════════════════════════════════
   ② on にすると run の揺れが消える
   ══════════════════════════════════════════════════════════════════ */
console.log('\n② fabgate.canceltoken = on');
{
  gates({ 'fabgate.canceltoken': 'on' });
  const a = EX.sanitizeMeasurementsForDelivery(runA);
  const b = EX.sanitizeMeasurementsForDelivery(runB);
  ok(a.kept.length === b.kept.length && a.kept.length === COMMON.length,
    `**2 run が同じ納品になる** (${a.kept.length} = ${b.kept.length} 行)`);
  ok(JSON.stringify(a.kept.map((x) => x.name)) === JSON.stringify(b.kept.map((x) => x.name)),
    '   項目の並びも一致する');
  ok(b.anomalies.length === UNPERFORMED.length,
    `   落とした ${UNPERFORMED.length} 件は**黙って消さず** anomalies に載る`, `${b.anomalies.length} 件`);
  ok(b.anomalies.every((x) => /non_value_token/.test(String(x.reason))), '   理由が名指しで付く');
  ok(a.kept.length === EX.sanitizeMeasurementsForDelivery(runA).kept.length,
    '   空で返った run は on/off で変わらない (落とす相手がいない)');
}

/* ══════════════════════════════════════════════════════════════════
   ③ 結果は 1 つも落とさない (ここが緩むと捏造でなく欠落を作る)
   ══════════════════════════════════════════════════════════════════ */
console.log('\n③ 落としてはいけないもの');
{
  gates({ 'fabgate.canceltoken': 'on' });
  const keep = [
    m('HBs抗体', '3.0 >', 'mIU/mL', null, '10.0'),
    m('抗サイログロブリン抗体', '10.0>', 'IU/mL', null, '19.3'),
    m('HBs抗体判定', '(-)'),
    m('G6PD', '(+)'),
    m('尿蛋白', '(±)'),
    m('白血球', '5800', '/μL'),
    m('所見', '異常所見なし'),
    m('便中ヘリコバクターピロリ抗原', '陰性'),
  ];
  const r = EX.sanitizeMeasurementsForDelivery(keep);
  const got = new Set(r.kept.map((x) => String(x.name)));
  for (const k of keep) ok(got.has(k.name), `   ${k.name} = ${JSON.stringify(k.value)} は残る`);
  ok(r.anomalies.length === 0, '   anomalies は 0 件', JSON.stringify(r.anomalies));

  // **完全一致のみ** — 部分一致にすると下が落ちる。
  const partial = [
    m('検査中止の判断', '陰性'),            // 名前に「中止」。値は結果
    m('CRP', '0.370'),
    m('備考', 'キャンセル待ち'),            // 「キャンセル」を含むが完全一致しない
  ];
  const rp = EX.sanitizeMeasurementsForDelivery(partial);
  ok(rp.kept.length === partial.length,
    '   **部分一致で落とさない** (「キャンセル待ち」「検査中止の判断」は残る)', `${rp.kept.length} 行`);

  // 数値があれば触らない
  const numeric = EX.sanitizeMeasurementsForDelivery([m('中止', '12.3', 'mg/dL')]);
  ok(numeric.kept.length === 1, '   **数値が取れている行は落とさない** (名前が「中止」でも結果は結果)');
}

/* ══════════════════════════════════════════════════════════════════
   ④ 落とすもの (表記ゆれを含む)
   ══════════════════════════════════════════════════════════════════ */
console.log('\n④ 落とすもの');
{
  gates({ 'fabgate.canceltoken': 'on' });
  for (const v of ['キャンセル', 'ｷｬﾝｾﾙ', '検査キャンセル', '中止', '検査中止', '未実施', ' キャンセル ']) {
    const r = EX.sanitizeMeasurementsForDelivery([m('尿蛋白', v)]);
    ok(r.kept.length === 0 && r.anomalies.length === 1, `   ${JSON.stringify(v)} は落ちる`);
  }
  ok(EX.NON_VALUE_TOKENS.length === 5, '   語の一覧は 5 件 (憶測で足さない)', EX.NON_VALUE_TOKENS.join('/'));
  ok(EX.isNonValueToken({ value: 'キャンセル', value_num: 12 }) === false,
    '   value_num があれば isNonValueToken は false');
}

/* ══════════════════════════════════════════════════════════════════
   ⑤ 設定の口が在る
   ══════════════════════════════════════════════════════════════════ */
console.log('\n⑤ app_config');
{
  const src = readFileSync('src/lib/app-config.ts', 'utf8');
  ok(/fabgate\.canceltoken/.test(src), "   CONFIG_SPECS に 'fabgate.canceltoken' が在る");
  ok(/fabgate\.canceltoken'[^}]*default: 'off'/.test(src.replace(/\n/g, ' ')),
    '   **既定は off** (🎯 回帰ゼロを確認してから on にする)');
}

console.log(`\n${'='.repeat(60)}\nPASS ${pass} / FAIL ${fails.length}`);
if (fails.length) { for (const f of fails) console.log(`  ✗ ${f}`); process.exit(1); }
console.log('すべて通りました。');
