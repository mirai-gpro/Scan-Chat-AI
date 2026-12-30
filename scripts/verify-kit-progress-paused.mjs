#!/usr/bin/env node
/**
 * verify:kit-progress-paused — **進捗管理を「準備中」で止めているキット**の表示を固定する。
 *
 * 発注者指示 2026-12-30: 腸内フローラ検査（wellfort-site `test_kits.kit_code = 'gut_flora'`）は
 *   検査会社・結果の受け取り方・発送時期の詳細が未決定。**タカセへの出荷指示（出荷予定）にだけ
 *   載せ、進捗管理は「準備中」で一旦停止する。**
 *
 * 【静かに壊れる】止めたつもりでも、①`shipmentLabel()` が日時列から段階を作れば
 *   「発送済」「受取済」が出る ②自己申告ボタンや撮影ブロックの条件は日時列を直接見ているので、
 *   ステッパーだけ消しても**ボタンは出る**。画面はエラーにならない。
 *
 *   A. `shipmentLabel()` / `testTypeLabel()` の実物を動かす（esbuild で束ねて import）
 *   B. ダッシュボードの行（KitProgressRows）と /kit のカードが、止めたキットでは
 *      段階・自己申告・撮影・配送メタを描かない分岐の中にあること
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0;
const fails = [];
const ok = (label, cond, detail) => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fails.push(label); console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`); }
};
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

console.log('\nA. shipmentLabel / testTypeLabel（実物）');
const out = join(mkdtempSync(join(tmpdir(), 'kit-paused-')), 'dq.mjs');
execFileSync(join(ROOT, 'node_modules/.bin/esbuild'),
  [join(ROOT, 'src/lib/dashboard-queries.ts'), '--bundle', '--platform=node', '--format=esm', `--outfile=${out}`, '--log-level=error']);
const m = await import(pathToFileURL(out).href);
const base = { test_type: 'gut_flora', shipped_at: null, user_received_at: null, user_returned_at: null, lab_received_at: null, lab_completed_at: null };
ok('腸内フローラは止めたキットに入っている', m.isProgressPaused('gut_flora') === true);
ok('他のキット（血液・がんリスク・遺伝子・AI疾病予測）は止めていない',
  ['blood', 'cancer_urine', 'genetics', 'ai_prediction', 'health_checkup', '', null].every((t) => m.isProgressPaused(t) === false));
for (const [label, extra] of [
  ['予定だけ', {}],
  ['発送済の日時が入っても', { shipped_at: '2027-01-10T00:00:00Z' }],
  ['受取・返送・検査完了の日時が入っても', { shipped_at: '2027-01-10', user_received_at: '2027-01-12', user_returned_at: '2027-01-15', lab_completed_at: '2027-02-01' }],
]) {
  const st = m.shipmentLabel({ ...base, ...extra });
  ok(`腸内フローラ: ${label}「準備中」・段階 0`, st.label === '準備中' && st.step === 0 && st.tone === 'unknown', JSON.stringify(st));
}
ok('陽性対照: 血液は従来どおり日時から段階を作る（受取済 = 3）',
  m.shipmentLabel({ ...base, test_type: 'blood', shipped_at: '2027-01-10', user_received_at: '2027-01-12' }).step === 3);
ok('腸内フローラの表示名', m.testTypeLabel('gut_flora').name === '腸内フローラ検査');
ok('止めたキットの文は「準備中」', /準備中/.test(m.PROGRESS_PAUSED_NOTE));

console.log('\nB. 止めたキットでは段階・申告・撮影・配送メタを描かない');
{
  const rows = read('src/components/dashboard/KitProgressRows.astro');
  ok('ダッシュボード: 止めたかどうかを isProgressPaused で決めている（自前で判定しない）',
    /const paused = isProgressPaused\(s\.test_type\);/.test(rows));
  ok('ダッシュボード: ステッパーは paused でない分岐の中', /\{paused \? \([\s\S]*?PROGRESS_PAUSED_NOTE[\s\S]*?\) : \([\s\S]*?SHIPMENT_STAGES\.map/.test(rows));
  ok('ダッシュボード: 「受け取りました」「返送しました」は !paused のときだけ',
    (rows.match(/\{!paused && canSelfReport &&/g) || []).length === 2 && !/\{canSelfReport &&/.test(rows));
  const kit = read('src/pages/kit.astro');
  ok('/kit: 止めたかどうかを isProgressPaused で決めている', /const paused = isProgressPaused\(s\.test_type\);/.test(kit));
  const branch = kit.slice(kit.indexOf('{paused ? ('));
  const elseStart = branch.indexOf(') : (');
  const pausedPart = branch.slice(0, elseStart);
  const restPart = branch.slice(elseStart);
  ok('/kit: 止めたキットの分岐は文だけ（段階・申告・撮影・配送メタを含まない）',
    elseStart > 0 && /PROGRESS_PAUSED_NOTE/.test(pausedPart)
    && !/SHIPMENT_STAGES|data-self-report|ExternalIdCapture|tracking_no/.test(pausedPart));
  ok('/kit: タイムライン・申告・撮影・配送メタは paused でない分岐にある',
    ['SHIPMENT_STAGES.map', 'data-self-report', '<ExternalIdCapture', 's.tracking_no'].every((x) => restPart.indexOf(x) > 0
      && restPart.indexOf(x) < restPart.indexOf('</article>')));
}

console.log('\n────────────────────────────────────────');
console.log(`PASS ${pass} / FAIL ${fails.length}`);
if (fails.length) for (const f of fails) console.log(`  - ${f}`);
process.exit(fails.length ? 1 : 0);
