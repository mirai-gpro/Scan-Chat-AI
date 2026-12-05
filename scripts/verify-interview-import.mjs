#!/usr/bin/env node
/**
 * verify:interview-import — 管理者が送り先 ID を指定して問診を書き出す口の検査。
 *
 * ① 回答の検査 (`interview-admin-import.ts`) を実際に動かす
 *    - 紙の問診票 1 名ぶん (共通問診表の回答) が通る
 *    - 選択肢に無い自由記述は止めずに原文のまま渡し、一覧に出す (トランスコスモス裁定 Q8/Q9 と同じ)
 *    - 知らない設問 ID / 分岐で出ない設問への回答 / 型違い / matrix の形違い は止める
 *    - スライダーは engine と同じ `"7 / 10"` に揃う
 * ② 実施日の検査 (実在・未来不可)
 * ③ API の作り (テキスト検査)
 *    - 認可が最初・年齢と性別を body から受け取らない・dryRun は書く前に返す
 *    - S3 未設定を成功に見せない・完了記録は書けた後
 *    - 本人経路 `/api/interview/export` に手を入れていない (管理者の口を足しただけ)
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('node_modules/.cache', { recursive: true });

const out = 'node_modules/.cache/verify-interview-import.mjs';
writeFileSync('node_modules/.cache/interview-import-entry.ts',
  `export * from '../../src/lib/interview-admin-import';\nexport { formatAnswerLabel, QUESTIONS } from '../../src/scripts/chat/interview-script';\n`);
execSync(
  `npx esbuild node_modules/.cache/interview-import-entry.ts --bundle --packages=external --platform=node --format=esm --log-level=error "--define:import.meta.env={}" --outfile=${out}`,
  { stdio: 'inherit' },
);
const m = await import(`../${out}`);

let pass = 0;
const fails = [];
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${label}${extra ? '  — ' + extra : ''}`); }
  else { fails.push(label); console.log(`FAIL  ${label}${extra ? '  — ' + extra : ''}`); }
};
const read = (f) => readFileSync(f, 'utf8');

// 共通問診表 (Microsoft Forms) の紙 1 名ぶん。自由記述は原文のまま。
const PAPER = {
  'B-HEIGHT': '178.5',
  'B-WEIGHT': '73',
  'B-WEIGHT-CHANGE': ['該当するものはない'],
  'H-SYMPTOMS': ['なし'],
  'H-CURRENT': ['なし'],
  'H-PAST': ['なし'],
  'S-STATUS': '吸ったことはない',
  'D-FREQ': '週2〜3日飲む',
  'D-YEARS': '24',
  'D-AMOUNT': '1〜2合',
  'F-HABITS': ['何でも食べる', '食べる速度が早い', '外食が多い'],
  'F-FREQ': '野菜・海藻類：ほぼ毎日 / フルーツ：週2〜3回 / 魚・海産物：週2〜3回 / 赤身肉・加工肉：週2〜3回 / 揚げ物・脂っこい食事：週1回以下 / 塩分の多い食事：週1回以下 / 間食・甘いもの：週1回以下 / カフェイン（コーヒー、エナジードリンクなど）：ほぼ毎日 / ご飯（お米）：週4〜5回',
  'F-CAFFEINE': 'コーヒー約3杯',
  'F-RICE': '120g',
  'F-VEG': '普通',
  'F-DIET-RESTRICT': '食事制限している',
  'F-DIET-METHOD': ['野菜中心'],
  'E-FREQ': '週3〜4日',
  'E-TIME': '60〜90分',
  'E-SPEED': '速い',
  'E-SITTING': '8',
  'E-TYPE': ['ウォーキング', 'ジョギング・ランニング', '筋力トレーニング', 'スポーツ（球技・武道等）'],
  'M-HAS': 'ある',
  'M-NAME': 'プロテイン',
  'M-PERIOD': '1年以上',
  'M-FREQ': '週1〜3回',
  'SL-HOURS': '6〜7時間',
  'SL-QUALITY': '良い',
  'SL-STRESS': '7 / 10',
};

console.log('\n① 回答の検査');
{
  const r = m.checkImportAnswers(PAPER);
  ok(r.ok, '紙の問診票 1 名ぶんが通る', JSON.stringify(r.problems));
  ok(Object.keys(r.answers).length === 29, '29 問がそのまま残る', String(Object.keys(r.answers).length));
  ok(r.answers['F-CAFFEINE'] === 'コーヒー約3杯' && r.answers['F-RICE'] === '120g',
    '自由記述は選択肢へ寄せずに原文のまま渡す (裁定 Q8/Q9 と同じ)');
  const off = r.offOption.map((o) => `${o.id}=${o.value}`).sort();
  ok(JSON.stringify(off) === JSON.stringify(['D-YEARS=24', 'E-SITTING=8', 'F-CAFFEINE=コーヒー約3杯', 'F-RICE=120g']),
    '選択肢に無い値は 4 件とも一覧に出る (人が確認する)', off.join(', '));
  ok(JSON.stringify(r.missing) === JSON.stringify(['EXAM-TYPE']), '分岐上出るのに回答が無いのは EXAM-TYPE だけ', r.missing.join(','));
  ok(JSON.stringify(r.multiOnSingle) === JSON.stringify(['E-TYPE']) && Array.isArray(r.answers['E-TYPE']) && r.answers['E-TYPE'].length === 4,
    'アプリでは単一選択の E-TYPE に紙の複数回答があっても 1 件に落とさず、一覧に出す', r.multiOnSingle.join(','));
  ok(!('S-COUNT' in r.answers) && !r.missing.includes('S-COUNT'), '吸ったことはない人に喫煙本数を求めない (分岐は engine の resolvePath)');
}
{
  const r = m.checkImportAnswers({ ...PAPER, 'SL-STRESS': 7 });
  ok(r.ok && r.answers['SL-STRESS'] === 7, 'スライダーは engine と同じ数値で持つ (数値で渡したとき)');
  const rs = m.checkImportAnswers(PAPER);
  ok(rs.answers['SL-STRESS'] === 7, '"7 / 10" で渡しても数値 7 にする (文字列で持つと表示が「7 / 10 / 10」になる)');
  const label = m.formatAnswerLabel(m.QUESTIONS['SL-STRESS'], rs.answers['SL-STRESS']);
  ok(label === '7 / 10', '表示ラベルは engine と同じ「7 / 10」', label);
  const r2 = m.checkImportAnswers({ ...PAPER, 'SL-STRESS': '11' });
  ok(!r2.ok, 'スライダーの範囲外は止める');
}
{
  const r = m.checkImportAnswers({ ...PAPER, 'X-UNKNOWN': 'a' });
  ok(!r.ok && r.problems.some((p) => p.id === 'X-UNKNOWN'), '知らない設問 ID は止める');
}
{
  const r = m.checkImportAnswers({ ...PAPER, 'S-COUNT': '5〜10本' });
  ok(!r.ok && r.problems.some((p) => p.id === 'S-COUNT'), '分岐で出ない設問への回答は止める (吸ったことはない × 喫煙本数)');
}
{
  const r = m.checkImportAnswers({ ...PAPER, 'H-PAST': 'なし' });
  ok(!r.ok && r.problems.some((p) => p.id === 'H-PAST'), '複数選択に文字列 1 個は止める (1 件に落とさない)');
  const r2 = m.checkImportAnswers({ ...PAPER, 'S-STATUS': ['吸ったことはない'] });
  ok(!r2.ok && r2.problems.some((p) => p.id === 'S-STATUS'), 'chip (単一選択) に配列は止める (紙でも単一の設問)');
  const r3 = m.checkImportAnswers({ ...PAPER, 'H-PAST': [] });
  ok(!r3.ok, '空の配列は止める (黙って「なし」にしない)');
}
{
  const r = m.checkImportAnswers({ ...PAPER, 'F-FREQ': '野菜・海藻類:ほぼ毎日' });
  ok(!r.ok && r.problems.some((p) => p.id === 'F-FREQ'), 'matrix の区切りが違えば止める');
  const r2 = m.checkImportAnswers({ ...PAPER, 'F-FREQ': '野菜：毎日' });
  ok(!r2.ok, 'matrix の行・列が定義に無ければ止める');
}
{
  ok(!m.checkImportAnswers(null).ok && !m.checkImportAnswers([]).ok && !m.checkImportAnswers({}).ok,
    '空・配列・null は止める');
}

console.log('\n② 実施日');
{
  const now = new Date('2026-12-05T03:00:00Z');
  ok(m.isPastOrTodayDate('2026-12-05', now), '今日 (JST) は可');
  ok(!m.isPastOrTodayDate('2026-12-06', now), '未来は不可');
  ok(!m.isPastOrTodayDate('2026-02-30', now), '実在しない日は不可');
  ok(!m.isPastOrTodayDate('20261205', now) && !m.isPastOrTodayDate(undefined, now), '形の違うものは不可');
}

console.log('\n③ API の作り');
{
  const api = read('src/pages/api/admin/interview-import.ts')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const at = (s) => api.indexOf(s);
  ok(at('isAdminAuthorized(request)') > 0 && at('isAdminAuthorized(request)') < at('request.json()'),
    '認可は body を読む前');
  ok(!/body\.(dateOfBirth|sex)/.test(api), '年齢・性別を body から受け取らない (サーバで取り直す)');
  ok(at('resolveTargetSubject(uid)') > 0, '対象者の属性は本人経路と同じ resolveTargetSubject');
  ok(at('isPastOrTodayDate(completedOn)') > 0 && !/new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/.test(api),
    '実施日は必須で、今日へ落とさない');
  ok(at('body.dryRun === true') > 0 && at('body.dryRun === true') < at('putFiles('), 'dryRun は書く前に返す');
  ok(at("'s3_not_configured'") > 0 && at("'s3_not_configured'") < at('putFiles('), 'S3 未設定を成功に見せない');
  ok(at('recordInterviewCompletion(') > at('putFiles('), '完了記録は書けた後');
  ok(at('isKnownSubject(uid)') > 0 && at('isKnownSubject(uid)') < at('putFiles('), '実在しない ID へは書かない');
  ok(!/dateOfBirth:\s*subject\.dateOfBirth[\s\S]*summary[\s\S]*dateOfBirth/.test(api) && !/date_of_birth/.test(api),
    '応答に生年月日を出さない');
  const self = read('src/pages/api/interview/export.ts');
  ok(/clientId: targetUid/.test(self), '本人経路は従来どおりログイン中の本人へ書く (変えていない)');
  ok(read('.github/workflows/ci.yml').includes('npm run verify:interview-import'), 'CI に入っている');
}

console.log(`\n${fails.length === 0 ? '✅' : '❌'} verify:interview-import — ${pass} / ${pass + fails.length}`);
if (fails.length) {
  console.log('\n落ちた検査:');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
