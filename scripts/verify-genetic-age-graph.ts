/**
 * 遺伝子検査の年齢別発症予測グラフ: Elith 受け入れ形式の検査 (2026-12-07 Elith 回答で確定)。
 * 実物の `checkGeneticAgeGraphs` を動かす。受け入れ形式は通し、2023-02-24 で落ちた形は止める。
 */
import { checkGeneticAgeGraphs, AGE_GRAPH_PAIR_KEY, AGE_GRAPH_SINGLE_KEY } from '../src/lib/elith-genetic';

let pass = 0, fail = 0;
function ok(cond: boolean, label: string) {
  if (cond) { pass++; console.log(`  ok  ${label}`); } else { fail++; console.log(`  FAIL ${label}`); }
}
const n = (items: unknown[]) => checkGeneticAgeGraphs(items).length;
const base = { 項目名: '2型糖尿病', 発症リスク倍率: '1.54倍', 発症率: '40.6%' };

console.log('① 受け入れ形式は通す');
ok(n([{ ...base, [AGE_GRAPH_PAIR_KEY]: { '40代': { あなた: '3.2%', 平均: '2.1%' }, '50代': { あなた: '7.8%', 平均: '5.4%' } } }]) === 0, 'Elith の例 (本人と平均)');
ok(n([{ ...base, [AGE_GRAPH_SINGLE_KEY]: { '40代': '0.12‰' } }]) === 0, 'Elith の例 (1 系列・‰)');
ok(n([{ ...base }]) === 0, 'グラフのキーが無い項目');
ok(n([{ 項目名: '体質', 発症率: '少し高い' }]) === 0, '倍率の無い体質系');

console.log('② 合わない形は止める');
ok(n([{ ...base, [AGE_GRAPH_PAIR_KEY]: { '40代': '3.2%(本人) 2.1%(平均)' } }]) === 1, '本人と平均の欄に文字列 1 つ (2023-02-24 で落ちた形)');
ok(n([{ ...base, [AGE_GRAPH_SINGLE_KEY]: { '40代': { あなた: '3.2%', 平均: '2.1%' } } }]) === 1, '1 系列のキーに本人と平均');
ok(n([{ ...base, [AGE_GRAPH_PAIR_KEY]: [{ 年齢層: '40歳', 本人予測: 3.2, 平均参考値: 2.1 }] }]) === 1, '配列 (取り下げた当社原案)');
ok(n([{ ...base, [AGE_GRAPH_PAIR_KEY]: { '40代': { あなた: 3.2, 平均: 2.1 } } }]) === 1, '値が数値');
ok(n([{ ...base, [AGE_GRAPH_PAIR_KEY]: { '40代': { あなた: '3.2%', 平均: null } } }]) === 1, '値が null');
ok(n([{ ...base, [AGE_GRAPH_PAIR_KEY]: { '40代': { あなた: '3.2%' } } }]) === 1, '平均が欠ける');
ok(n([{ ...base, [AGE_GRAPH_SINGLE_KEY]: { '40代': '3.2' } }]) === 1, '単位が無い');
ok(n([{ ...base, [AGE_GRAPH_PAIR_KEY]: {} }]) === 1, '空のオブジェクト');
ok(n([{ ...base, [AGE_GRAPH_PAIR_KEY]: null }]) === 1, 'キーはあるが null');
ok(n([{ ...base, 年齢別発症予測データ: { '40代': '3.2%' } }]) === 1, '受け入れ形式でないキー名');
const p = checkGeneticAgeGraphs([{ ...base }, { ...base, [AGE_GRAPH_SINGLE_KEY]: { '40代': '3.2' } }]);
ok(p.length === 1 && p[0].index === 1 && p[0].name === '2型糖尿病', '問題の位置と項目名を返す');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
