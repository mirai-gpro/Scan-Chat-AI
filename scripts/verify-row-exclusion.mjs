#!/usr/bin/env node
/**
 * verify:row-exclusion — 追加検査の登録で、管理者が読み取り結果から行を外す処理の検査。
 *
 * 【守るもの】
 *   ① 外した行は `measurements` からも Markdown からも消える。**本物のパーサ
 *      (`measurementsFromMarkdown`) で組み直して確かめる** — Elith への検診納品は
 *      保存した Markdown から組み直すので、`measurements` だけ外しても Elith へは渡る
 *   ② ほかの行には触らない (同じ値 "(-)" の別の行・同じ名前の別の値)
 *   ③ 特定できなければ外さずに `unmatched` を返す (呼び出し側は何も書かずに止める)
 *   ④ 元の parts を書き換えない
 *   ⑤ finalize はこの判定を**何かを書く前に**行い、外せなければ 400 で止まる
 *
 * 黄さんの健診 (2026-02-10) で実際に出た形をそのまま使う:
 *   上腹部超音波の「胆のうポリープ単発 / 2mm」は前回欄にしか無いのに今回として読まれた。
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const CACHE = 'node_modules/.cache';
mkdirSync(CACHE, { recursive: true });
writeFileSync(`${CACHE}/row-exclusion-entry.ts`,
  `export * from '../../src/lib/additional-row-exclusion';\nexport { measurementsFromMarkdown } from '../../src/lib/elith-export';\n`);
const out = `${CACHE}/verify-row-exclusion.mjs`;
execSync(
  `npx esbuild ${CACHE}/row-exclusion-entry.ts --bundle --packages=external --platform=node --format=esm --log-level=error "--define:import.meta.env={}" --outfile=${out}`,
  { stdio: 'inherit' },
);
const m = await import(`../${out}`);

let pass = 0;
const fails = [];
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${label}${extra ? '  — ' + extra : ''}`); }
  else { fails.push(label); console.log(`FAIL  ${label}${extra ? '  — ' + extra : ''}`); }
};

const MD = `## 上腹部超音波・血清

| No | 検査項目 | 検査項目詳細 | 読み取った値 | 推論値 | 単位 | 下限値 | 上限値 | 判定 | 備考 |
|----|----------|--------------|--------------|--------|------|--------|--------|------|------|
| 1 | 上腹部超音波 | 上腹部超音波 | 胆のうポリープ単発 | - | - | - | - | - | - |
| 2 | 上腹部超音波 | 上腹部超音波 | 胆嚢ポリープ2mm | - | - | - | - | - | - |
| 3 | その他 | その他 | 前立腺病変 | - | - | - | - | - | - |
| 4 | 感染症 | HCV抗体 | (-) | - | - | - | - | - | - |
| 5 | 感染症 | HBc抗体 | (-) | - | - | - | - | - | - |
| 6 | 感染症 | TP抗体 | (-) | - | - | - | - | - | - |
| 7 | アルブミン | アルブミン | 4.5 | - | g/dL | - | - | - | - |
`;
const parsed = (md) => m.measurementsFromMarkdown(md).kept.map((x) => `${x.name}=${x.value}`);
// 画面に出る行 = scan-part の measurements。パーサの名前をそのまま使う (実機と同じ流れ)
const part = (md = MD, page = 1) => ({
  page, raw_markdown: md,
  measurements: m.measurementsFromMarkdown(md).kept.map((x) => ({ ...x })),
});
const nameOf = (v) => m.measurementsFromMarkdown(MD).kept.find((x) => x.value === v)?.name;

const all = parsed(MD);
console.log('組み直し前:', all.join(' / '));
ok(all.length === 7, '検体の Markdown は 7 行に組み直せる (前提)', String(all.length));

console.log('\n① 外した行は measurements からも Markdown からも消える');
{
  const p1 = nameOf('胆のうポリープ単発');
  const p2 = nameOf('胆嚢ポリープ2mm');
  const hbc = m.measurementsFromMarkdown(MD).kept.find((x) => String(x.name).includes('HBc'))?.name;
  const r = m.applyRowExclusions([part()], [
    { page: 1, name: p1, value: '胆のうポリープ単発' },
    { page: 1, name: p2, value: '胆嚢ポリープ2mm' },
    { page: 1, name: hbc, value: '(-)' },
  ]);
  ok(r.unmatched.length === 0 && r.removed === 3, '3 行とも特定できた', JSON.stringify(r.unmatched));
  const after = parsed(r.parts[0].raw_markdown);
  console.log('   組み直し後:', after.join(' / '));
  ok(!after.some((s) => s.includes('ポリープ')), 'Markdown を組み直してもポリープの 2 行は出ない (Elith へ渡らない)');
  ok(!after.some((s) => s.includes('HBc')), 'HBc抗体の行も出ない');
  ok(!r.parts[0].measurements.some((x) => String(x.value).includes('ポリープ') || String(x.name).includes('HBc')),
    '画面の行 (measurements) からも消えている');

  console.log('\n② ほかの行には触らない');
  ok(after.length === 4, '残りは 4 行', String(after.length));
  ok(after.some((s) => s.includes('HCV') && s.endsWith('(-)')) && after.some((s) => s.includes('TP') && s.endsWith('(-)')),
    '同じ値 "(-)" のほかの行 (HCV抗体・TP抗体) は残る');
  ok(after.some((s) => s.endsWith('前立腺病変')) && after.some((s) => s.endsWith('4.5')), '前立腺病変・アルブミンは残る');
}

console.log('\n③ 特定できなければ外さない');
{
  const r = m.applyRowExclusions([part()], [{ page: 1, name: 'HBc抗体', value: '(+)' }]);
  ok(r.unmatched.length === 1 && r.removed === 0, '値が違えば unmatched (別の値の行を代わりに外さない)');
  ok(parsed(r.parts[0].raw_markdown).length === 7, '何も消えていない');
  const r2 = m.applyRowExclusions([part()], [{ page: 2, name: nameOf('胆のうポリープ単発'), value: '胆のうポリープ単発' }]);
  ok(r2.unmatched.length === 1, '無いページを指したら unmatched');
  // measurements にはあるが Markdown の表には無い形 (表の行が書き換わっていた等)
  const odd = part();
  odd.raw_markdown = MD.replace('| 1 | 上腹部超音波 | 上腹部超音波 | 胆のうポリープ単発 |', '| 1 | 腹部エコー所見 | | 胆のうポリープ単発 |');
  const r3 = m.applyRowExclusions([odd], [{ page: 1, name: nameOf('胆のうポリープ単発'), value: '胆のうポリープ単発' }]);
  const stillThere = parsed(r3.parts[0].raw_markdown).some((s) => s.endsWith('胆のうポリープ単発'));
  ok(r3.unmatched.length === 1 || !stillThere,
    '表の行を名前で特定できないときは unmatched (黙って measurements だけ外さない)', `unmatched=${r3.unmatched.length} stillThere=${stillThere}`);
}

console.log('\n④ 元の parts を書き換えない');
{
  const orig = part();
  const before = JSON.stringify(orig);
  m.applyRowExclusions([orig], [{ page: 1, name: nameOf('胆のうポリープ単発'), value: '胆のうポリープ単発' }]);
  ok(JSON.stringify(orig) === before, '呼び出し元の parts はそのまま');
}

console.log('\n⑤ 入力の形');
{
  ok(JSON.stringify(m.parseExclusions(undefined)) === '[]', '無ければ空 (従来どおり)');
  ok(m.parseExclusions([{ page: 0, name: 'a', value: 'b' }]) === null, 'ページ 0 は不可');
  ok(m.parseExclusions([{ page: 1, name: '', value: 'b' }]) === null, '名前が空は不可');
  ok(m.parseExclusions('x') === null, '配列でなければ不可');
  ok(m.parseExclusions(Array.from({ length: 51 }, () => ({ page: 1, name: 'a', value: 'b' }))) === null, '51 件以上は不可');
}

console.log('\n⑥ finalize の作り');
{
  const src = readFileSync('src/pages/api/admin/special-additional-tests/finalize.ts', 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    .replace(/^import[\s\S]*?from\s+'[^']+';\s*$/gm, ''); // import 行の名前に当てない
  const post = src.slice(src.indexOf('export const POST')); // 手前の補助関数の定義に当てない
  const at = (s) => post.indexOf(s);
  const firstWrite = Math.min(...['readAdditionalOriginal(', 'saveAdditionalArtifact(', 'getServerSupabase(', 'putFiles(']
    .map(at).filter((i) => i > 0));
  ok(at('applyRowExclusions(') > 0 && at('applyRowExclusions(') < firstWrite, '外す判定は原本の読み出し・DB 保存より前');
  ok(at("'exclusion_not_found'") > 0 && at("'exclusion_not_found'") < firstWrite, '特定できなければ書く前に 400');
  ok(/const parts = excluded\.parts;/.test(src), '以降の処理は外した後の parts を使う');
  ok(/exclusions\.length && isItemsFormat\(testType\)/.test(src), '遺伝子・AI疾病発症予測では外させない (行の形が違う)');
  ok(readFileSync('.github/workflows/ci.yml', 'utf8').includes('npm run verify:row-exclusion'), 'CI に入っている');
}

console.log(`\n${fails.length === 0 ? '✅' : '❌'} verify:row-exclusion — ${pass} / ${pass + fails.length}`);
if (fails.length) {
  console.log('\n落ちた検査:');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
