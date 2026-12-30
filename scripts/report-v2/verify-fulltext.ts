/**
 * Elith 受領原稿の全文掲載を検証する (2026-12-09 P0)。合成データだけを使う (実データは使わない)。
 *
 *   npm run verify:report-v2-fulltext                 … HTML 照合 + 退行注入 (CI の A 層)
 *   npm run verify:report-v2-fulltext -- --pdf <outdir> … 加えて PDF を作り、PDF の文字と照合・ページ番号を記録・
 *                                                         はみ出しを測り、結果 JSON と Markdown を <outdir> に出す
 *                                                         (Chromium と pdftotext が要る。<outdir> はリポジトリの外)
 *
 * 文章量・見出し数・メニュー数を変えた受領 JSON (3 通り) でも欠落 0 を確かめる。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runReportV2 } from '../../src/lib/report-v2/pipeline';
import { buildSyntheticFiles, MemorySource, SYN_UID, type SyntheticFile } from '../../src/lib/report-v2/synthetic-fixture';
import { APPROVED } from '../../src/lib/report-v2/approved-fixed';
import { CONTENT_HEADINGS, INFO_SLOT_RULES, pickInfoSlot } from '../../src/lib/report-v2/info-slots';
import { L } from '../../src/lib/report-v2/labels';
import { checkElithFullText, elithLines, extractElithSource, fullTextCheckMarkdown, removedOnlyMarkers, type ElithSource } from '../../src/lib/report-v2/elith-fulltext';
import { checkElithPlacement, planElithLayout } from '../../src/lib/report-v2/elith-layout';
import { stubTransport } from './stub-llm';
import { applyEmphasis, resolveEmphasis } from '../../src/lib/report-v2/emphasis';
import { LIMITS, SELECT_SLOTS, sentenceCatalog, usableSelection, validateSelection, coverGroups, findingCards } from '../../src/lib/report-v2/elith-select';
import { renderReportV2, type RenderAssets } from '../../src/lib/report-v2/render';

const PINS = { HealthCheckupData: '2025_12_25', HealthAgeData: '2025_12_25', Other: '2026_09_02', GeneticTestResultData: '2026_10_05', LifestyleQuestionnaireData: '2026_10_05' } as const;
let pass = 0; const fails: string[] = [];
const ok = (c: unknown, name: string) => { if (c) pass++; else { fails.push(name); console.log('  ✗ ' + name); } };

const MENU_DISHES = ['鶏肉、しめじ、ごぼう、青菜を米と一緒に炊き上げた、出汁の風味を楽しめる一品です。', '鮭とブロッコリー、玉ねぎを蒸し焼きにし、レモンと黒こしょうで仕上げます。',
  '豆腐、わかめ、ねぎを合わせた味噌汁に、すりごまを加えて香りを足します。', 'さば、大根、しょうがを煮て、塩分を控えめにした煮物です。'];
const menus = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1}. **メニュー${i + 1}「季節の一皿 ${i + 1}」**\n- 材料: ${MENU_DISHES[i % 4]}\n- ポイント: 食物繊維とたんぱく質を一緒にとれます。詳しくは https://www.mhlw.go.jp/menu/${i + 1} を参照。`).join('\n\n');

/** 合成の受領本文を差し替える (選定世代 2026_11_29 の report_text.json)。 */
function withReport(mut: (r: Record<string, any>) => void): SyntheticFile[] {
  const files = buildSyntheticFiles();
  const f = files.find((x) => x.side === 'output' && x.relativeKey === 'date/2026_11_29/report_text.json')!;
  const r = JSON.parse(JSON.stringify(f.json));
  mut(r);
  f.json = r;
  return files;
}
const VARIANTS: Record<string, (r: Record<string, any>) => void> = {
  base: () => {},
  menus18: (r) => {
    r.diet = { section_name: '食事', actual_chars: 9999, text: r.diet.text + '\n\n### 3. 具体的なメニュー例\n\n' + menus(18)
      + '\n\n### 6. 続け方と注意点\n\n- 深呼吸: 4 秒吸って 6 秒吐く呼吸を 5 回くり返します。\n- 散歩: 昼休みに 10 分外を歩きます。\n- 入浴: 38〜40℃のお湯に 15 分つかります。\n\n> 同じ文が 2 回出ても削らない\n> 同じ文が 2 回出ても削らない\n\n---\n\n単独の * 記号と **閉じていない強調 もそのまま。' };
  },
  large: (r) => {
    for (const k of Object.keys(r)) if (r[k] && typeof r[k] === 'object' && typeof r[k].text === 'string') r[k].text = [r[k].text, r[k].text, r[k].text].join('\n\n');
    r.diet.text += '\n\n### 具体的なメニュー例\n\n' + menus(30);
    r.nutrients.text += '\n\n#### 小見出し\n\n本文 A。\n\n##### さらに小さい見出し\n\n本文 B。https://example.org/a?b=1&c=2';
  },
  // 実際の受領の形 (2026-12-05 受領と同じ書式。文章は合成): 番号つき小見出し・【】の行・**名前**：説明 の箇条書き
  shaped: (r) => {
    const items = (cat: string, n: number) => `【${cat}】\n` + Array.from({ length: n }, (_, i) => `- **${cat}の例${i + 1}**：合成の説明文です。`).join('\n');
    r.diet = { section_name: '食事アドバイス', actual_chars: 1, text: ['### 1. 食事改善の目的', '', '合成の目的の段落です。', '', '### 2. 食材の選び方', '', '【主食】', '合成の主食の説明です。', '', '【主菜】', '合成の主菜の説明です。',
      '', '### 3. 具体的なメニュー例', '', items('和定食', 2), '', items('洋定食', 2), '', '### 4. 1か月の食事改善プラン', '', '合成の導入です。', '', '【第1週】', '合成の第1週です。', '', '【第2週】', '合成の第2週です。',
      '', '### 5. コンビニ・外食での選び方', '', '【共通ルール】', '合成の共通ルールです。', '', '### 6. 続け方と注意点', '', '合成の続け方です。'].join('\n') };
    r.exercise = { section_name: '運動アドバイス', actual_chars: 1, text: ['### 1. 運動の目的と現在地', '', '合成の現在地です。', '', '### 2. 有酸素運動', '', '合成の導入です。', '', '- **ウォーキング**：合成の説明です。', '- **速歩**：合成の説明です。', '', '合成の結びです。'].join('\n') };
    r.lifestyle = { section_name: 'ライフスタイル総合', actual_chars: 1, text: ['合成の前置きです。', '', '### 1. 飲酒習慣', '', '【現状評価】', '合成の評価です。', '', '【行動提案】', '合成の提案です。', '', '### 6. 健康管理習慣', '', '【現状評価】', '合成の評価です。'].join('\n') };
  },
  // 受領の実書式と同じ小見出しの並び (2026-12-05 受領の見出しだけを写した。本文は合成)
  realshape: (r) => {
    const sec = (name: string, heads: string[], body: (h: string, i: number) => string) => ({ section_name: name, actual_chars: 1, text: heads.map((h, i) => `### ${h}\n\n${body(h, i)}`).join('\n\n') });
    const plain = (h: string) => `${h}についての合成の本文です。`;
    r.abstract = { section_name: 'アブストラクト', actual_chars: 1, text: '食事については、合成の段落です。\n\n身体活動については、合成の段落です。\n\n休養については、合成の段落です。' };
    r.summary = sec('総評', ['1. 現在の健康状態', '2. これまでの変化と生活習慣', '3. 健康管理で大切にしたいこと', '4. これからの進め方'], plain);
    r.blood_analysis = sec('検査値フィードバック', ['腎機能', '糖代謝', '脂質代謝', '尿酸', '肝機能', '血球', 'その他'],
      (h) => h === '糖代謝' ? '空腹時血糖についての合成の本文です。' : h === '尿酸' ? '尿酸についての合成の本文です。' : h === 'その他' ? 'BMIと腹囲についての合成の本文です。' : plain(h));
    r.diet = sec('食事アドバイス', ['1. 食事改善の目的', '2. 食材の選び方', '3. 具体的なメニュー例', '4. 1か月の食事改善プラン', '5. コンビニ・外食での選び方', '6. 続け方と注意点'],
      (h, i) => i === 1 ? '【主食】\n合成の主食です。\n\n【主菜】\n合成の主菜です。\n\n【副菜】\n合成の副菜です。' : i === 2 ? '【和定食】\n- **合成の一皿**：合成の説明です。'
        : i === 3 ? '【第1週】\n合成の第1週です。\n\n【第2週】\n合成の第2週です。\n\n【第3週】\n合成の第3週です。\n\n【第4週】\n合成の第4週です。' : plain(h));
    r.exercise = sec('運動アドバイス', ['1. 運動の目的と現在地', '2. 有酸素運動', '3. 筋力を維持する運動', '4. 日常活動・疲労をためない動き', '5. 安全に続けるポイント'],
      (h, i) => i === 0 ? plain(h) : `- **${h.slice(3)}の例**：合成の説明です。`);
    r.sleep = sec('睡眠・ストレス管理', ['1. 睡眠の質を整える', '2. ストレス対処法', '3. 個別コンディションの確認と記録', '4. 生活リズムを整える'], plain);
    r.lifestyle = sec('ライフスタイル総合', ['1. 飲酒習慣', '2. 喫煙習慣', '3. 仕事中の過ごし方', '4. 通勤・移動の活かし方', '5. 余暇の充実と社会的なつながり', '6. 健康管理習慣'],
      () => '【現状評価】\n合成の評価です。\n\n【行動提案】\n合成の提案です。');
    r.medical_visit = sec('医療受診の目安', ['1. 最優先の所見とその理由', '2. まず確認すること', '3. 相談先とタイミング', '4. 相談時の準備と確認後の進め方'],
      (h, i) => i === 0 ? '空腹時血糖が基準値を上回っています (合成)。' : plain(h));
    r.nutrients = sec('必要とする栄養素/サプリ情報', ['1. 優先栄養素と理由', '2. 摂取状況を確認するポイント', '3. 補給方法'], plain);
  },
};
/**
 * 見本 21 ページ (Tect様 A4 見本 20261205) のどのページに載るかの期待値。対応表 (SECTION_RULES) から作らず、
 * 見本の章立てを見て手で書いた独立の仕様 (表を書き換えても、この期待値と食い違えば落ちる)。
 */
const SAMPLE_SPEC: [string, string, string][] = [
  ['summary', '1. 現在の健康状態', 'summary'], ['summary', '4. これからの進め方', 'summary'],
  ['blood_analysis', '腎機能', 'findings'], ['blood_analysis', 'その他', 'findings'],
  ['diet', '1. 食事改善の目的', 'diet'], ['diet', '2. 食材の選び方', 'food'], ['diet', '3. 具体的なメニュー例', 'menus'],
  ['diet', '4. 1か月の食事改善プラン', 'fourweek'], ['diet', '5. コンビニ・外食での選び方', 'fourweek'], ['diet', '6. 続け方と注意点', 'fourweek'],
  ['exercise', '1. 運動の目的と現在地', 'exercise'], ['exercise', '2. 有酸素運動', 'exercise2'], ['exercise', '3. 筋力を維持する運動', 'exercise2'],
  ['exercise', '4. 日常活動・疲労をためない動き', 'exercise2'], ['exercise', '5. 安全に続けるポイント', 'exercise2'],
  ['sleep', '1. 睡眠の質を整える', 'sleep'], ['sleep', '4. 生活リズムを整える', 'sleep'],
  ['lifestyle', '1. 飲酒習慣', 'alcohol'], ['lifestyle', '2. 喫煙習慣', 'alcohol'], ['lifestyle', '3. 仕事中の過ごし方', 'alcohol'],
  ['lifestyle', '4. 通勤・移動の活かし方', 'alcohol'], ['lifestyle', '5. 余暇の充実と社会的なつながり', 'alcohol'], ['lifestyle', '6. 健康管理習慣', 'health'],
  ['medical_visit', '1. 最優先の所見とその理由', 'health'], ['nutrients', '3. 補給方法', 'health'],
];
const EXPECT_SLOT: Record<string, [string, RegExp, string][]> = {
  shaped: [['diet', /食事改善の目的|目的の段落/, 'diet'], ['diet', /主食|主菜/, 'food'], ['diet', /和定食|洋定食/, 'menus'], ['diet', /第1週|第2週|1か月|導入/, 'fourweek'],
    ['diet', /共通ルール|続け方/, 'fourweek'], ['exercise', /現在地/, 'exercise'], ['exercise', /有酸素|ウォーキング|速歩|結び/, 'exercise2'], ['lifestyle', /飲酒|前置き/, 'alcohol'], ['lifestyle', /健康管理/, 'health']],
};


/** PDF を作るときだけ、組版の確認用に公式ロゴと無地の写真 (3:2・文字なし) を入れる (紙面の文章には影響しない) */
let previewAssets: RenderAssets | undefined;
function makePreviewAssets(): RenderAssets {
  const png = (f: string) => `data:image/png;base64,${readFileSync(join('public', f)).toString('base64')}`;
  const ph = (c1: string, c2: string) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1536" height="1024"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="1536" height="1024" fill="url(#g)"/><circle cx="1100" cy="380" r="220" fill="#ffffff" opacity=".35"/></svg>`).toString('base64')}`;
  return { wellfortLogo: png('wellfort_logo.png'), welltectLogo: png('welltect_logo.png'),
    photos: { diet: ph('#c9d8b6', '#7fa36b'), food: ph('#e8d3b0', '#b9895a'), exercise: ph('#b8d4de', '#5d93a8'), sleep: ph('#c9c6e0', '#6f6aa3'), alcohol: ph('#e2c4c4', '#a86b6b'), checkup: ph('#cfe3e1', '#4f9a94') } };
}
async function buildHtml(files: SyntheticFile[]) {
  const r = await runReportV2(new MemorySource(files), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS as never, displayName: 'テスト', synthetic: true,
    now: () => new Date('2026-12-09T00:00:00Z'), llm: stubTransport('ok'), assets: previewAssets });
  return r;
}
const srcOf = (files: SyntheticFile[]): ElithSource => extractElithSource(files.find((x) => x.relativeKey === 'date/2026_11_29/report_text.json')!.json);

async function main() {
  const pdfIdx = process.argv.indexOf('--pdf');
  const outDir = pdfIdx > 0 ? resolve(process.argv[pdfIdx + 1] ?? mkdtempSync(join(tmpdir(), 'rv2-fulltext-'))) : null;
  if (outDir && outDir.startsWith(process.cwd())) throw new Error('出力先はリポジトリの外にしてください');
  if (outDir) previewAssets = makePreviewAssets();

  // ① 記号の扱い (取ってよいのは記号だけ)
  ok(elithLines('### 見出し')[0].display === '見出し' && elithLines('- **強調**と本文')[0].display === '強調と本文', '① 見出し・箇条書き・強調の記号だけを取る');
  ok(elithLines('1. 番号は文字として残す')[0].display === '1. 番号は文字として残す', '① 番号付きの行は番号も本文として残す');
  ok(elithLines('**閉じていない強調')[0].display === '**閉じていない強調', '① 対になっていない記号は文字として残す');
  ok(removedOnlyMarkers('### 見出し', '見出し') && !removedOnlyMarkers('### 見出しです', '見出し'), '① 取り除いた文字が記号以外なら検出する');

  const results: Record<string, unknown> = {};
  for (const [name, mut] of Object.entries(VARIANTS)) {
    const files = withReport(mut);
    const src = srcOf(files);
    const r = await buildHtml(files);
    ok(!!r.html, `② ${name}: 紙面ができる`);
    if (!r.html) continue;
    { const band = r.html.match(/<div class="band-r">([\s\S]*?)<\/div>/)?.[1] ?? ''; // 2026-12-10 発注者指示: 実年齢に基準日の注記
      ok(!/\u5b9f\u5e74\u9f62/.test(band) || band.includes('\u30a6\u30a7\u30eb\u30cd\u30b9\u5e74\u9f62\u3068\u5b9f\u5e74\u9f62\u306f\u3001\u3044\u305a\u308c\u3082\u4eba\u9593\u30c9\u30c3\u30af\u30fb\u691c\u8a3a\u306e\u691c\u67fb\u65e5\u6642\u70b9\u306e\u3082\u306e\u3067\u3059\u3002'), `② ${name}: 表紙の実年齢に「検査日時点」の注記が添う`); }
    { // 2026-12-10 Welltect 指摘: 大見出しは章の最初のページだけ・その下に Elith の小見出しの一覧
      ok(r.html.includes("ch.matches('.preview-banner,header.ph,p.eyebrow')") && !/ch\.matches\('[^']*h1[^']*'\)/.test(r.html) && !r.html.includes("querySelector('h2.big')"), `② ${name}: 続きのページは大見出しを写さない (h1・表紙の行動見出し)`);
      const tocs = [...r.html.matchAll(/<section class="page[^"]*" data-slot="([^"]+)">[\s\S]*?<div class="toc">[\s\S]*?<ol>([\s\S]*?)<\/ol>/g)];
      ok(tocs.length > 0 && tocs.every((t) => t[1] !== 'menus' && t[1] !== 'refs' && [...t[2].matchAll(/<li([^>]*)>/g)].length >= 2 && [...t[2].matchAll(/<li([^>]*)>/g)].every((li) => /data-elc="/.test(li[1]))), `② ${name}: 章の内容の一覧は Elith の小見出しの再掲だけ (${tocs.length} 章)`);
      ok(new Set(tocs.map((t) => t[1])).size === tocs.length, `② ${name}: 内容の一覧は 1 章に 1 つ`); }
    { // ⑥ 見出し適合ルール (2026-12-16): 見本の内容依存の見出しは、中身 (LLM が選んだ Elith の文・検査値の事実) があるときだけ。never は出さない
      const bad: string[] = [];
      for (const [k, h] of Object.entries(CONTENT_HEADINGS)) {
        const label = (L as Record<string, string>)[h.label]; const e = label.replace(/&/g, '&amp;');
        const at = [...r.html.matchAll(new RegExp(`>${e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}<`, 'g'))];
        if (h.show === 'never' && at.length) bad.push(`${k}:never`);
        for (const m of at) { const tail = r.html.slice(m.index!, m.index! + 4000); const body = tail.slice(0, tail.indexOf('</div>')); if (!/data-el[ck]="|<li>/.test(body)) bad.push(`${k}:empty`); }
      }
      ok(bad.length === 0, `⑥ ${name}: 見本の内容依存の見出しは対応する中身があるときだけ (${bad.join(',') || '違反なし'})`);
      ok(!/<h2>[^<]*<\/h2>\s*(?:<\/div>)?\s*(?:<div class="blk[^"]*">)?\s*<\/div>/.test(r.html) && !/<div class="card"><h3>[^<]*<\/h3><\/div>/.test(r.html), `⑥ ${name}: 見出しだけの空カード・空の見出しを残さない`);
      ok(!r.html.includes('\u8a66\u4f5c\u7248\u30fb\u533b\u5b66\u7684\u5185\u5bb9\u78ba\u8a8d\u524d') && !r.html.includes('__FOOTER__') && !/@bottom-left/.test(r.html) && /@bottom-right/.test(r.html), `④ ${name}: フッターの文言を出さず、ページ番号は残す`);
    }
    const c = checkElithFullText(src, r.html);
    ok(c.ok, `② ${name}: 全文掲載 ${c.totals.shown}/${c.totals.textLines} 行・欠落 ${c.totals.missing}・改変 ${c.totals.altered}・URL ${c.totals.urlsShown}/${c.totals.urlsExpected}・未表示キー ${c.undisplayedKeys.join(',') || 'なし'}`);
    const pl = checkElithPlacement(src.sections, r.html);
    ok(pl.ok, `② ${name}: 全行が見本の対応ページに配置 (配置違い ${pl.misplaced}・ページ外 ${pl.outside}・末尾の全文ページ ${pl.fullTextPage ? 'あり' : 'なし'})`);
    for (const [key, re, slot] of EXPECT_SLOT[name] ?? []) {
      const plan = planElithLayout(src.sections);
      const hits = plan.subs.filter((x) => x.key === key && [x.heading, ...x.body].some((l) => l && re.test(l.line.display)));
      ok(hits.length > 0 && hits.every((x) => x.slot === slot), `② ${name}: ${key} の「${re.source}」は見本の ${slot} ページ`);
    }
    ok((r.generation as unknown as { elithFullText?: { ok: boolean } }).elithFullText?.ok === true && r.generation.status !== 'needs_review' || !c.ok,
      `② ${name}: 生成の記録に全文掲載の結果が残り、合格なら公開を止めない`);
    if (name === 'menus18') {
      const dietLines = elithLines(src.sections.find((s) => s.key === 'diet')!.text).filter((l) => l.display.startsWith('材料: '));
      ok(dietLines.length === 18 && dietLines.every((l) => r.html!.includes(l.display.replace(/&/g, '&amp;'))), '② メニュー 18 件の説明が全文で載る');
      ok(r.html.includes('鶏肉、しめじ、ごぼう、青菜を米と一緒に炊き上げた、出汁の風味を楽しめる一品です。'), '② 指摘の例文 (炊き込みご飯の説明) が 1 文字も欠けずに載る');
      ok(c.sections.find((s) => s.key === 'diet')!.duplicated.length === 0 && (r.html.match(/同じ文が 2 回出ても削らない/g) ?? []).length === 2, '② 原稿に 2 回ある文は 2 回とも載る (重複排除しない)');
    }
    if (name === 'realshape') {
      const plan = planElithLayout(src.sections);
      for (const [key, head, slot] of SAMPLE_SPEC) {
        const sub = plan.subs.find((x) => x.key === key && x.heading?.line.display === head);
        ok(sub?.slot === slot, `② 見本どおりの配置: ${key}「${head}」→ ${slot} (実際 ${sub?.slot ?? 'なし'})`);
      }
      const seg = (slot: string) => { const i = r.html!.search(new RegExp(`<section class="page[^"]*"[^>]*data-slot="${slot}"`)); return i < 0 ? '' : r.html!.slice(i, r.html!.indexOf('<section class="page', i + 10) >>> 0); };
      const f = seg('findings');
      ok(/class="badge"/.test(f) && /class="fv"/.test(f), '② 見本 p6: 基準外の検査値がある系統のカードに「確認」バッジと値の行が出る');
      ok(/class="next"/.test(f), '② 見本 p6: 医療受診の目安が名指しした項目のカードに次の行動の枠が出る');
      ok(/class="card pri" data-slotcard="summaryPriority"><h3 data-elk="summary"/.test(seg('summary')), '② 見本 p3: 総評の最後の小見出しを強調の枠に置き、見出しは Elith の小見出しそのまま (2026-12-16)');
      ok(/class="card[^"]*"/.test(seg('diet')) && /class="[^"]*\bweeks\b/.test(seg('diet')) && /class="[^"]*\bg3\b/.test(seg('diet')), '② 見本 p2: 見直したいこと・食材・1か月の要素が残る');
      ok(/class="[^"]*\bw4\b/.test(seg('fourweek')) && /class="[^"]*\bchecks\b/.test(seg('fourweek')), '② 見本 p11: 週のカードとチェック欄が残る');
      ok(/class="[^"]*\bstrips\b/.test(seg('exercise')), '② 見本 p12: 運動種目の帯が残る');
      const cov = seg('cover');
      ok((cov.match(/class="act[ "]/g) ?? []).length === 5 && /<em>5<\/em>/.test(cov), '② 見本 p1: 5 つの行動 (足りない飲酒・検査結果は受領原稿の該当章を再掲して埋め、件数を減らさない)');
      ok(/data-elc="lifestyle:/.test(cov) && /data-elc="medical_visit:/.test(cov), '② 見本 p1: 追加した行動は受領原稿の再掲 (data-elc) で、文を作らない');
      ok(/class="muted">\u5065\u8a3a /.test(f), '② 見本 p6: 値の行に出典 (健診) と検査日を添える');
      const cards = f.split('<div class="card find').slice(1);
      const other = cards.find((x) => x.includes('\u305d\u306e\u4ed6'));
      ok(!!other && /class="fv"/.test(other) && !/class="badge"/.test(other), '② 見本 p6: 値はあるが基準範囲内の系統 (その他) には確認バッジを付けない');
      // 2026-12-09 残課題の一括解消: 見本の要素 (記録・すでに良い習慣・運動 2 枠・睡眠 2 枠・次の行動の原文) を戻した
      // 2026-12-09 最終仕様: Elith 原稿のある紙面に LLM の個別文を載せない (記録行は原稿に無いので出さない・枠は空欄で残す)
      const tracks = [...cov.matchAll(/<p class="track">[^<]*?\uFF1A([^<]*)<\/p>/g)].map((x) => x[1]);
      ok(tracks.length >= 1 && tracks.every((t) => Object.values(APPROVED.coverTrack).includes(t)), '② 追加指示: 表紙の「記録：」は見本の承認済み固定文だけ (LLM 文ではない)');
      { // 2026-12-09 最終仕上げ: 情報表示欄は対応表 (章・小見出し・段落) だけで中身を決め、当たらない欄は未充足のまま残す
        const P = planElithLayout(src.sections);
        const sel = usableSelection(r.document?.elithSelection, src.sections);
        ok(!!sel && sel.dropped >= 1, '② 2026-12-10: 文番号の選択が保存され、原稿に無い番号は照合で捨てる');
        for (const slot of Object.keys(INFO_SLOT_RULES).filter((k) => k !== 'dietFocus') as (keyof typeof INFO_SLOT_RULES)[]) {
          const pk = pickInfoSlot(P, slot, sel);
          const unf = r.html.includes(`<!--unfilled:${slot}:${pk.status}-->`);
          const shown = new RegExp(`data-unfilled="${slot}"|data-slotcard="${slot}"><h3>[^<]*</h3></div>`).test(r.html);
          ok(pk.status === 'filled' ? !unf : unf && !shown, `② 強調・空欄: 情報表示欄 ${slot} は原文があれば掲載し、無いときは見出し・枠ごと出さず印だけ残す (${pk.status}${pk.reason ? `: ${pk.reason}` : ''})`);
          for (const it of pk.items.filter((x) => x.text !== undefined)) // 文単位の再掲は原文の 1 文そのまま (切り詰め・言い換えなし)
            ok(it.ref.line.display.includes(it.text!) && /\u3002$/.test(it.text!) && r.html.replace(/<mark class="em(?: em-g)?">|<\/mark>/g, "").includes(`data-elc="${it.key}:${it.ref.n}">${it.text!.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}<`), `② 最終確認: ${slot} の再掲は原稿の 1 文をそのまま (${it.key}:${it.ref.n})`);
        }
        ok(!/match:|RegExp|\.test\(/.test(readFileSync('src/lib/report-v2/info-slots.ts', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), '② 最終仕上げ: 情報表示欄の対応は語の一致で文を拾わない (見出しの表と LLM の文番号だけ)');
        const ss = seg('summary');
        ok(ss.includes('<h3>\u3067\u304d\u3066\u3044\u308b\u3053\u3068 \u2014 \u7d99\u7d9a</h3>') && ss.includes('<h3>\u6539\u5584\u30fb\u78ba\u8a8d\u304c\u5fc5\u8981</h3>') && !ss.includes('\u4eca\u6708\u306e\u512a\u5148\u884c\u52d5'), '② 見本 p3: 「できていること — 継続」「改善・確認が必要」の枠・「今月の優先行動」の欄名は出さない (2026-12-16)');
        // 2026-12-10 発注者指摘: 小見出しを丸ごと入れると枠の名前と中身が合わない → 2 枠は総評の文を LLM が選んで再掲
        const keepPk = pickInfoSlot(P, 'summaryKeep', sel), chkPk = pickInfoSlot(P, 'summaryCheck', sel);
        ok(keepPk.status === 'filled' && chkPk.status === 'filled' && [...keepPk.items, ...chkPk.items].every((it) => it.key === 'summary' && it.text !== undefined), '② 結果のポイント: 2 枠は総評の文だけを文単位で再掲 (別の章の番号は照合で捨てる)');
        ok(!/data-slotcard="summary(?:Keep|Check)"/.test(ss) && !/class="g2 swap"/.test(ss), '② 結果のポイント: 2 枠に小見出しを丸ごと入れない・左右を入れ替えない');
        const sumHeads = P.subs.filter((x) => x.key === 'summary' && x.heading).map((x) => `data-elk="summary" data-ell="${x.heading!.n}"`);
        const pos = sumHeads.map((h) => ss.indexOf(h));
        ok(pos.every((x) => x >= 0) && pos.every((x, i) => i === 0 || x > pos[i - 1]), '② 結果のポイント: 総評の小見出しは全部、原稿の順で主たる掲載');
        const fd = seg('food');
        const fh = pickInfoSlot(P, 'foodHave', sel).status === 'filled', ft = pickInfoSlot(P, 'foodTry', sel).status === 'filled';
        ok(fd.includes('<h3>\u554f\u8a3a\u3067\u3067\u304d\u3066\u3044\u308b\u3053\u3068</h3>') === fh && fd.includes('<h3>\u6539\u5584\u5019\u88dc</h3>') === ft, '② 見本 p8: 「問診でできていること」「改善候補」は中身があるときだけ枠を出す');
        ok(!/<div class="g2[^"]*">(?:<!--unfilled:[^>]*-->)+<\/div>/.test(r.html) && !/<div class="g2[^"]*"><\/div>/.test(r.html), '② 強調・空欄: 中身の無いカードだけの並びは器ごと外す (空いた隙間を残さない)');
        const hm = seg("health");
        ok(/data-slotcard="hmRecords"><h3 data-elk="lifestyle"[^>]*>[^<]*\u5065\u5eb7\u7ba1\u7406\u7fd2\u6163<\/h3>[\s\S]*?data-elk="lifestyle"/.test(hm) && /data-slotcard="hmNutrition"><h3 class="elsec">[^<]+<\/h3>[\s\S]*?data-elk="nutrients"/.test(hm)
          && !hm.includes(L.hmRecords) && !hm.includes(L.hmNutrition) && !hm.includes(L.hmLabActions), '② 見本 p16 (2026-12-16): 健康管理習慣・栄養素の枠の見出しは Elith の小見出し・章名 (見本の欄名「健康管理の記録」等は出さない)');
        ok((r.html.match(/<div class="g2"><div class="card"><h3 data-elk="medical_visit"/g) ?? []).length >= 1, '⑤ 医療受診の目安の小見出しは結果のポイントと同じ 2 列のカード');
      }
      ok(!/<h3>(すでに良い習慣|既にできていること|改善したいこと|継続したい習慣|確認・改善したい習慣)<\/h3><div class="lines">/.test(r.html), '② 追加指示: 情報表示欄を記入欄 (罫線) にしない');
      const sheets = [...r.html.matchAll(/<table class="check">([\s\S]*?)<\/table>/g)].map((x) => x[1]);
      const fixedRows = new Set<string>([...APPROVED.sheetDiet, ...APPROVED.sheetDietReview, ...APPROVED.sheetLife]);
      ok(sheets.length >= 4 && sheets.every((t) => [...t.matchAll(/<tr><td>([\s\S]*?)<\/td>/g)].every((c) => c[1] === '' || fixedRows.has(c[1]) || /^<span data-elc="[^"]+"[^>]*>[^<]+<\/span>$/.test(c[1]))),
        '② 見本 p17-19: チェックシートの行は見本の承認済み定型項目か Elith の再掲 (data-elc) だけ');
      ok(APPROVED.sheetDiet.every((t) => sheets.some((x) => x.includes(`<td>${t}</td>`))) && APPROVED.sheetLife.every((t) => sheets.some((x) => x.includes(`<td>${t}</td>`))), '② 見本 p17・p19: 食事・生活管理の定型項目がそろう');
      const sel = usableSelection(r.document?.elithSelection, src.sections);
      for (const [slot, t, is] of [['diet', 'すでに良い習慣', 'dietGood'], ['exercise', '既にできていること', 'exGood'], ['exercise', '改善したいこと', 'exImprove'], ['sleep', '継続したい習慣', 'sleepKeep'], ['sleep', '確認・改善したい習慣', 'sleepImprove']] as const)
        ok(seg(slot).includes(`<h3>${t}</h3>`) === (pickInfoSlot(planElithLayout(src.sections), is, sel).status === 'filled'), `② 見本: ${slot} ページの「${t}」は中身があるときだけ出る`);
      for (const is of SELECT_SLOTS) // 2026-12-10: 文の位置で決めていた欄は LLM の選択だけ。選択が無ければ出さない
        ok(INFO_SLOT_RULES[is].ref === null && INFO_SLOT_RULES[is].select === true && pickInfoSlot(planElithLayout(src.sections), is, null).status !== 'filled'
          && pickInfoSlot(planElithLayout(src.sections), is, sel).status === ((sel?.slots[is]?.length ?? 0) > 0 ? 'filled' : 'unmapped'), `② 2026-12-10: ${is} は位置で文を決めず LLM の選択だけで出す`);
      { // 2026-12-09 重要文の強調: 位置表 (emphasis.ts) の文だけを、原文のまま <mark> で囲む
        const P = planElithLayout(src.sections);
        const { targets } = resolveEmphasis(P, sel);
        const marks = [...r.html.matchAll(/<mark class="em( em-g)?">([\s\S]*?)<\/mark>/g)];
        const plain = (x: string) => x.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
        ok(marks.length > 0 && marks.every((m) => targets.some((t) => t.text === plain(m[2]) && (t.tone === 'gold') === !!m[1])), `② 強調: 囲んだ文はすべて LLM が選んだ原稿の文そのもの (${marks.length} 箇所)`);
        ok(marks.some((m) => m[1]) && marks.filter((m) => m[1]).every((m) => targets.find((t) => t.text === plain(m[2]))?.key === 'medical_visit'), '② 強調: ゴールドは医療受診の目安「最優先の所見」だけ');
        const bare = r.html.replace(/<mark class="em(?: em-g)?">|<\/mark>/g, '');
        ok(applyEmphasis(bare, targets).html === r.html, '② 強調: 強調は <mark> を挿すだけ (外すと元の紙面と同一・文字の追加・削除なし)');
        const missed = resolveEmphasis(P, sel).missed;
        console.log(`  強調: 選択 ${targets.length + missed.length} 件中 原稿に当たった ${targets.length} 件 / 紙面で囲めた ${marks.length} 箇所 / 当たらなかった番号 ${missed.length}`);
      }
      const nb = f.match(/<p class="next">[\s\S]*?<\/p>/g) ?? [];
      ok(nb.length > 0 && nb.every((x) => /data-elc="medical_visit:/.test(x)), '② 見本 p6: 次の行動は受領「医療受診の目安」の原文 (data-elc) で、文を作らない');
      { // 2026-12-10: 選択が無い (LLM が落ちた・原稿が変わった) 回は、選ぶ欄・強調・テーマ写真・次の行動を出さない (fail-closed)
        const doc0 = JSON.parse(JSON.stringify(r.document)) as NonNullable<typeof r.document>;
        const none = renderReportV2({ ...doc0, elithSelection: null }, {});
        const stale = renderReportV2({ ...doc0, elithSelection: { ...doc0.elithSelection!, textHash: 'other' } }, {});
        for (const [lab, h] of [['選択なし', none], ['原稿の指紋が違う', stale]] as const) {
          ok(!/<mark class="em/.test(h) && !/<p class="next">/.test(h) && SELECT_SLOTS.every((is) => h.includes(`<!--unfilled:${is}:unmapped-->`)),
            `② 2026-12-10 ${lab}: 強調・次の行動・選ぶ欄を出さない`);
          const covH = h.slice(h.indexOf('data-slot="cover"'), h.indexOf('<section class="page', h.indexOf('data-slot="cover"') + 10));
          const actHead = /<div class="act-b">(?:<span class="num">[^<]*<\/span>)?<h3>/;
          ok(!actHead.test(covH) && !/data-elc="(?:lifestyle|medical_visit):/.test(covH) && actHead.test(r.html.slice(r.html.indexOf('data-slot="cover"'))), `② 2026-12-10 ${lab}: 表紙はテーマの見出し・再掲の枠を足さない (選択があるときは出る)`);
          ok(checkElithFullText(src, h).ok, `② 2026-12-10 ${lab}: 全文掲載は選択の有無に関わらず合格`);
        }
      }
      { // 2026-12-10: LLM の応答の照合 (原稿に無い番号・章違い・上限超え・重複は捨てる)
        const P = planElithLayout(src.sections); const cat = sentenceCatalog(P);
        const nonMv = cat.find((c) => c.key !== 'medical_visit')!.id; const mvId = cat.find((c) => c.key === 'medical_visit')!.id;
        const cards = findingCards(P).map((c) => c.id); const g0 = coverGroups(P.bySlot.get('cover') ?? [])[0].id;
        const v = validateSelection(P, {
          slots: { dietGood: [cat[0].id, cat[0].id, 'x:1:0', cat[1].id, cat[2].id, cat[3].id], bogus: [cat[0].id] },
          emphasis: [...cat.slice(0, 60).map((c) => c.id), 'no:0:0'],
          coverThemes: [{ group: g0, theme: 'diet' }, { group: g0, theme: 'sleep' }, { group: 'no:1', theme: 'diet' }, { group: coverGroups(P.bySlot.get('cover') ?? [])[1]?.id ?? 'z', theme: 'hack' }],
          nextActions: [{ card: cards[0], sentence: nonMv }, { card: cards[1], sentence: mvId }, { card: 'no:0', sentence: mvId }],
        }, { model: 't', at: '2026-12-10T00:00:00Z', sections: src.sections });
        ok(v.slots.dietGood?.length === LIMITS.perSlot && new Set(v.slots.dietGood).size === LIMITS.perSlot && !('bogus' in v.slots), '② 照合: 欄は 3 件まで・重複と原稿に無い番号を捨てる');
        ok(v.emphasis.length <= LIMITS.emphasis && !v.emphasis.includes('no:0:0'), '② 照合: 強調は上限まで・原稿に無い番号を捨てる');
        const perHead = new Map<string, number>(); for (const id of v.emphasis) { const c = cat.find((x) => x.id === id)!; const h = `${c.key}:${c.sub.heading?.n ?? -1}`; perHead.set(h, (perHead.get(h) ?? 0) + 1); }
        ok([...perHead.values()].every((n) => n <= LIMITS.emphasisPerHeading), '② 照合: 強調は 1 つの小見出しにつき 2 件まで');
        ok(v.coverThemes[g0] === 'diet' && !('no:1' in v.coverThemes) && Object.values(v.coverThemes).every((t) => t === null || ['diet', 'exercise', 'sleep', 'alcohol', 'checkup'].includes(t)), '② 照合: 表紙のテーマは実在する塊・決まった語だけ (最初の答えを採る)');
        ok(v.nextActions[cards[0]] === null && v.nextActions[cards[1]] === mvId && !('no:0' in v.nextActions), '② 照合: 次の行動は「医療受診の目安」の文だけ');
        ok(v.dropped > 0 && validateSelection(P, 'garbage', { model: 't', at: '', sections: src.sections }).emphasis.length === 0, '② 照合: 形の違う応答は何も採らない');
      }
      ok(/\[\]\.every\.call\(nf\.children,isNote\)\)nf\.insertBefore\(f\.lastElementChild/.test(r.html), '② 注記だけのページを作らない (送り先が注記だけなら直前の段を一緒に送る)');
      const unesc = (x: string) => x.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
      const badCopies = [...r.html.replace(/<mark class="em(?: em-g)?">|<\/mark>/g, "").matchAll(/data-elc="([^":]+):(\d+)"[^>]*>([^<]*)</g)].filter(([, k, n, t]) => {
        const sec = src.sections.find((x) => x.key === k); const ln = sec ? elithLines(sec.text)[Number(n)] : undefined;
        return !ln || !t || !ln.display.includes(unesc(t));
      });
      ok(badCopies.length === 0, `② 再掲 (data-elc) の文字はすべて参照先の Elith 行の部分文字列 (不一致 ${badCopies.length} 件)`);
      const copies = (r.html.match(/data-elc="/g) ?? []).length;
      ok(copies > 0 && c.ok && c.sections.every((x) => x.duplicated.length === 0), `② 見本の要約欄の写し (data-elc ${copies} 件) は重複として数えない`);
    }
    results[name] = { html: r.html, src, check: c };
  }

  // ②' 受領原稿の誤字の小見出し (2026-12-09 実データ「日常活動・疲労をめない動き」) も同じ枠へ配置する (原文は直さない)
  {
    const typo = '4. 日常活動・疲労をめない動き';
    const plan = planElithLayout([{ key: 'exercise', section_name: '運動アドバイス', actual_chars: 1,
      text: ['1. 運動の目的と現在地', '2. 有酸素運動', '3. 筋力を維持する運動', typo, '5. 安全に続けるポイント'].map((h) => `### ${h}\n\n合成の本文です。`).join('\n\n') }] as never);
    const sub = plan.subs.find((x) => x.heading?.line.display === typo);
    ok(sub?.slot === 'exercise2', `②' 誤字の小見出し「${typo}」も見本の exercise2 ページ (実際 ${sub?.slot ?? 'なし'})`);
  }
  // ②'' 章名と同じ見出し「# 運動アドバイス」が章の先頭に付く書式 (2026-12-16 血液のみの受領) も運動のページへ置く
  {
    const plan = planElithLayout([{ key: 'exercise', section_name: '運動アドバイス', actual_chars: 1,
      text: '# 運動アドバイス\n\n' + ['1. 運動の目的と現在地', '2. 有酸素運動', '3. 筋力を維持する運動', '4. 日常活動・疲労をためない動き', '5. 安全に続けるポイント'].map((h) => `### ${h}\n\n合成の本文です。`).join('\n\n') }] as never);
    const top = plan.subs.find((x) => x.heading?.line.display === '運動アドバイス');
    ok(top?.slot === 'exercise' && plan.subs.filter((x) => x.slot === 'exercise2').length === 4, `②'' 章名と同じ見出しは exercise ページ (実際 ${top?.slot ?? 'なし'})`);
  }

  // ③ 退行注入: 欠け・改変・URL 落ち・未表示キー・順序の乱れは必ず FAIL
  {
    const files = withReport(VARIANTS.menus18);
    const src = srcOf(files);
    const html = (results.menus18 as { html: string }).html;
    const cut = html.replace('出汁の風味を楽しめる一品です。', '出汁の風味を活かす。');
    ok(!checkElithFullText(src, cut).ok && checkElithFullText(src, cut).totals.altered > 0, '③ 説明を短縮すると改変として FAIL');
    const drop = html.replace(/<(li|div|p)\b[^>]*data-elk="diet" data-ell="\d+"[^>]*>(?:(?!<\/\1>)[\s\S])*?\u6df1\u547c\u5438[\s\S]*?<\/\1>/, '');
    ok(checkElithFullText(src, drop).totals.missing > 0, '③ 具体例を 1 行落とすと欠落として FAIL');
    const noUrl = html.replace(/<a class="eu" href="[^"]+">([^<]+)<\/a>/, '');
    ok(!checkElithFullText(src, noUrl).ok, '③ URL を 1 件落とすと FAIL');
    ok(!checkElithFullText({ ...src, otherKeys: ['new_section'] }, html).ok, '③ 表示していないキーがあれば FAIL');
    const ln = [...html.matchAll(/<(p|li|h2|h3|h4|div|span|b)\b[^>]*data-elk="diet" data-ell="\d+"[^>]*>[\s\S]*?<\/\1>/g)];
    const sw = html.slice(0, ln[1].index) + ln[2][0] + html.slice(ln[1].index! + ln[1][0].length, ln[2].index) + ln[1][0] + html.slice(ln[2].index! + ln[2][0].length);
    ok(!checkElithFullText(src, sw).ok, '③ 章の中の行の順序を入れ替えると FAIL');
    const noHead = html.replace(/<span class="elh" data-elh="diet">[^<]*<\/span>/, '');
    ok(!checkElithFullText(src, noHead).ok, '③ 章の見出し (section_name) を落とすと FAIL');
    ok(!checkElithFullText(src, html.replace(/data-elk=/g, 'data-x=')).ok, '③ 受領原稿の部品を描かないと FAIL');
    const moved = html.replace(/data-slot="menus"/g, 'data-slot="sleep"');
    ok(!checkElithPlacement(src.sections, moved).ok || !/data-slot="menus"/.test(html), '③ 対応表と違うページに置くと配置違いで FAIL');
    const sh = withReport(VARIANTS.shaped); const shSrc = srcOf(sh); const shHtml = (results.shaped as { html: string }).html;
    ok(!checkElithPlacement(shSrc.sections, shHtml.replace(/data-slot="menus"/g, 'data-slot="sleep"')).ok, '③ メニューを別のページに置くと配置違いで FAIL');
    ok(!checkElithPlacement(shSrc.sections, shHtml.replace('<section class="page" data-slot="refs"', '<section class="page elith-full" data-slot="refs"')).ok, '③ 末尾に全文の付録ページを足すと FAIL');
    // 対応表に無い章が来たら紙面を作らない (黙って捨てない)
    let llmCalls = 0;
    // 文番号の選択 (select_elith・2026-12-10 承認) は文を書かないので数えない。原稿を書かせる呼び出しだけ数える
    const counting = (t: ReturnType<typeof stubTransport>) => ({ model: t.model, calls: t.calls, generate: (s: string, u: string, sc: unknown) => { if (JSON.parse(u).task !== 'select_elith') llmCalls++; return t.generate(s, u, sc); } });
    const run = (files: SyntheticFile[]) => runReportV2(new MemorySource(files), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS as never, displayName: 'テスト', synthetic: true,
      now: () => new Date('2026-12-09T00:00:00Z'), llm: counting(stubTransport('ok')) });
    const u1 = await run(withReport((r) => { r.extra_tips = { section_name: '追加の助言', text: '本文 A。' }; }));
    ok(u1.generation.status === 'generation_failed' && /elith_unknown_section:extra_tips/.test(String(u1.generation.error)) && !u1.html && llmCalls === 0,
      '③ 対応表に無い章 (extra_tips) は LLM を呼ばずに生成失敗で止める');
    const u2 = await run(withReport((r) => { r.diet.text += '\n\n### 9. 季節の特別コラム\n\n本文 C。'; }));
    ok(u2.generation.status === 'generation_failed' && /elith_unknown_heading:diet/.test(String(u2.generation.error)) && !u2.html && llmCalls === 0,
      '③ 対応表に無い小見出しは推測で置かず生成失敗で止める');
    const u3 = await run(withReport((r) => { r.diet.text = '### 3. 具体的なメニュー例\n\n本文。\n\n### 1. 食事改善の目的\n\n本文。'; }));
    ok(u3.generation.status === 'generation_failed' && /elith_heading_out_of_order/.test(String(u3.generation.error)) && llmCalls === 0, '③ 見本の順序に逆行する小見出しは止める');
    const noElith = buildSyntheticFiles().filter((f) => !(f.side === 'output' && /report_text\.json$/.test(f.relativeKey)));
    const u4 = await run(noElith);
    ok(u4.generation.status === 'generation_failed' && u4.generation.error === 'elith_source_missing' && !u4.html && llmCalls === 0,
      '③ Elith 受領原稿が無ければ LLM の紙面へ切り替えず生成失敗で止める');
    const u5 = await run(withReport(VARIANTS.base));
    ok(!!u5.html && u5.generation.status === 'complete_pending_approval' && llmCalls === 0, '③ 最終仕様: 正常な受領でも LLM の原稿生成を呼ばない (Elith 原稿を配置するだけ)');

    // ⑤ 問診: アプリの実際の書き出し (buildElithInterviewJson・本物の設問定義) をそのまま通し、
    //    睡眠時間・睡眠の質・ストレスが睡眠ページのタイルに出る (在る回答を「回答データがありません」にしない)
    const { buildElithInterviewJson } = await import('../../src/lib/interview-export');
    const iv = buildElithInterviewJson({ diagnosticId: 'd-test', diagnosticUserId: SYN_UID, completedAt: '2026-09-30T03:00:00Z',
      exportedAt: new Date('2026-09-30T03:00:00Z'), answers: { 'SL-HOURS': '6〜7時間', 'SL-QUALITY': '良い', 'SL-STRESS': 7 } } as never);
    const ivFiles = withReport(VARIANTS.base);
    const lf = ivFiles.find((x) => x.side === 'input' && /LifestyleQuestionnaireData_date_2026_10_05/.test(x.relativeKey))!;
    lf.json = { ...iv, client_id: SYN_UID };
    const ivRun = await run(ivFiles);
    const tiles = [...String(ivRun.html).matchAll(/<div class="tile ok"><span>([^<]*)<\/span><b class="sm">([^<]*)<\/b><small>([^<]*)<\/small>/g)].map((x) => [x[1], x[2], x[3]]);
    ok(tiles.some(([q, a]) => /睡眠時間/.test(q) && a === '6〜7時間'), '⑤ 問診 (実書き出し) の睡眠時間 6〜7時間 が睡眠タイルに出る');
    ok(tiles.some(([q, a]) => /睡眠の質/.test(q) && a === '良い'), '⑤ 問診 (実書き出し) の睡眠の質が睡眠タイルに出る');
    ok(tiles.some(([q, a]) => /ストレス/.test(q) && a === '7 / 10'), '⑤ 問診 (実書き出し) のストレス 7 / 10 が睡眠タイルに出る');
    ok(tiles.every(([, , d]) => /2026年9月30日/.test(d)), '⑤ タイルの日付は問診の実施日 (2026-09-30)');
  }

  // ④ PDF (任意): PDF の文字と照合・ページ番号・はみ出し
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    const { chromium } = await import('playwright');
    const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }));
    const summary: Record<string, unknown> = {};
    for (const [name, v] of Object.entries(results) as [string, { html: string; src: ElithSource; check: ReturnType<typeof checkElithFullText> }][]) {
      const page = await browser.newPage();
      await page.setContent(v.html, { waitUntil: 'load' });
      await page.waitForFunction(() => (window as unknown as { __reportReady?: boolean }).__reportReady === true, null, { timeout: 30000 }).catch(() => {});
      // はみ出し: 各行の要素が描画され、横にはみ出さず、祖先に切られていない
      const clip = await page.evaluate(() => {
        const bad: string[] = [];
        document.querySelectorAll<HTMLElement>('[data-ell]').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0 || el.scrollWidth > el.clientWidth + 1) { bad.push(`${el.dataset.elk}:${el.dataset.ell}`); return; }
          for (let a = el.parentElement; a; a = a.parentElement) {
            const cs = getComputedStyle(a);
            if (cs.overflow !== 'visible' || cs.overflowY !== 'visible') { const ar = a.getBoundingClientRect(); if (r.bottom > ar.bottom + 1 || r.right > ar.right + 1) { bad.push(`${el.dataset.elk}:${el.dataset.ell}`); break; } }
          }
        });
        return bad;
      });
      const pdfPath = join(outDir, `fulltext_${name}.pdf`);
      await page.pdf({ path: pdfPath, format: 'A4', printBackground: true, preferCSSPageSize: true });
      await page.close();
      const nPages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [pdfPath]).toString())?.[1] ?? 0);
      const norm = (s: string) => s.replace(/\s+/g, '');
      const pageTexts = Array.from({ length: nPages }, (_, i) => execFileSync('pdftotext', ['-f', String(i + 1), '-l', String(i + 1), '-raw', pdfPath, '-']).toString()
        .split('\n').filter((l) => !/Welltect\s*\|/.test(l) && !/^\s*\d{2}\s*\/\s*\d{2}\s*$/.test(l)).join('\n'));
      const starts: number[] = []; let all = '';
      pageTexts.forEach((t) => { starts.push(all.length); all += norm(t); });
      const pageAt = (pos: number) => { let p = 0; starts.forEach((s, i) => { if (pos >= s) p = i + 1; }); return p; };
      const missing: string[] = []; const pages: Record<string, number[]> = {}; const positions: { key: string; line: number; page: number }[] = [];
      for (const s of v.src.sections) {
        let cursor = 0; // 章どうしの並びは見本の配置に従う。章の中は受領の順
        const hp = all.indexOf(norm(s.sectionName), cursor);
        if (hp < 0) missing.push(`${s.key}:heading`);
        elithLines(s.text).forEach((l, n) => {
          if (!l.display.trim()) return;
          const t = norm(l.display);
          const at = all.indexOf(t, cursor);
          if (at < 0) { missing.push(`${s.key}:${n}`); return; }
          cursor = at + t.length;
          const pg = pageAt(at);
          positions.push({ key: s.key, line: n, page: pg });
          pages[s.key] = [...new Set([...(pages[s.key] ?? []), pg])];
        });
      }
      const pdfOk = missing.length === 0 && clip.length === 0 && v.check.ok;
      ok(pdfOk, `④ ${name}: PDF ${nPages} ページで全行が順に見つかる (欠落 ${missing.length}・はみ出し ${clip.length})`);
      const result = { variant: name, verdict: pdfOk ? 'PASS' : 'FAIL', html_check: { ok: v.check.ok, totals: v.check.totals, undisplayedKeys: v.check.undisplayedKeys,
        sections: v.check.sections.map(({ key, textLines, shown, missing: m, altered, outOfOrder, duplicated, urls, headingShown }) => ({ key, textLines, shown, missing: m, altered, outOfOrder, duplicated, urls, headingShown })) },
        pdf_check: { pages: nPages, missing, overflow: clip, positions } };
      writeFileSync(join(outDir, `fulltext_${name}.json`), JSON.stringify(result, null, 2));
      writeFileSync(join(outDir, `fulltext_${name}.md`), fullTextCheckMarkdown(v.check, pages)
        + `\n\n## PDF 照合\n\n| 項目 | 結果 | 合格条件 |\n|---|---|---|\n| ページ数 | ${nPages} | 文章量に応じて増減 |\n| PDF で見つからない行 | ${missing.length} | 0 |\n| ページ外・はみ出し | ${clip.length} | 0 |\n\n判定: **${pdfOk ? 'PASS / GO' : 'FAIL / NO-GO'}**\n`);
      summary[name] = { verdict: result.verdict, pages: nPages, lines: v.check.totals.textLines, missing: missing.length, overflow: clip.length };
    }
    await browser.close();
    writeFileSync(join(outDir, 'fulltext_summary.json'), JSON.stringify(summary, null, 2));
    console.log('PDF と検証結果:', outDir);
  }

  console.log(fails.length ? `❌ verify:report-v2-fulltext — ${fails.length} 件 FAIL / ${pass} PASS` : `✅ verify:report-v2-fulltext — ${pass} 件すべて PASS`);
  if (fails.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
