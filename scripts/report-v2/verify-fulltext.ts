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
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runReportV2 } from '../../src/lib/report-v2/pipeline';
import { buildSyntheticFiles, MemorySource, SYN_UID, type SyntheticFile } from '../../src/lib/report-v2/synthetic-fixture';
import { checkElithFullText, elithLines, extractElithSource, fullTextCheckMarkdown, removedOnlyMarkers, type ElithSource } from '../../src/lib/report-v2/elith-fulltext';
import { checkElithPlacement, planElithLayout } from '../../src/lib/report-v2/elith-layout';
import { stubTransport } from './stub-llm';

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
    r.diet = { section_name: '食事', actual_chars: 9999, text: r.diet.text + '\n\n### おすすめメニュー 18 選\n\n' + menus(18)
      + '\n\n### ストレス対策\n\n- 深呼吸: 4 秒吸って 6 秒吐く呼吸を 5 回くり返します。\n- 散歩: 昼休みに 10 分外を歩きます。\n- 入浴: 38〜40℃のお湯に 15 分つかります。\n\n> 同じ文が 2 回出ても削らない\n> 同じ文が 2 回出ても削らない\n\n---\n\n単独の * 記号と **閉じていない強調 もそのまま。' };
  },
  large: (r) => {
    for (const k of Object.keys(r)) if (r[k] && typeof r[k] === 'object' && typeof r[k].text === 'string') r[k].text = [r[k].text, r[k].text, r[k].text].join('\n\n');
    r.diet.text += '\n\n## メニュー 30 品\n\n' + menus(30);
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
};
const EXPECT_SLOT: Record<string, [string, RegExp, string][]> = {
  shaped: [['diet', /食事改善の目的|目的の段落/, 'diet'], ['diet', /主食|主菜/, 'food'], ['diet', /和定食|洋定食/, 'menus'], ['diet', /第1週|第2週|1か月|導入/, 'fourweek'],
    ['diet', /共通ルール|続け方/, 'fourweek'], ['exercise', /現在地/, 'exercise'], ['exercise', /有酸素|ウォーキング|速歩|結び/, 'exercise2'], ['lifestyle', /飲酒|前置き/, 'alcohol'], ['lifestyle', /健康管理/, 'health']],
};


async function buildHtml(files: SyntheticFile[]) {
  const r = await runReportV2(new MemorySource(files), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS as never, displayName: 'テスト', synthetic: true,
    now: () => new Date('2026-12-09T00:00:00Z'), llm: stubTransport('ok') });
  return r;
}
const srcOf = (files: SyntheticFile[]): ElithSource => extractElithSource(files.find((x) => x.relativeKey === 'date/2026_11_29/report_text.json')!.json);

async function main() {
  const pdfIdx = process.argv.indexOf('--pdf');
  const outDir = pdfIdx > 0 ? resolve(process.argv[pdfIdx + 1] ?? mkdtempSync(join(tmpdir(), 'rv2-fulltext-'))) : null;
  if (outDir && outDir.startsWith(process.cwd())) throw new Error('出力先はリポジトリの外にしてください');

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
    results[name] = { html: r.html, src, check: c };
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
    let unknownErr = '';
    try { await buildHtml(withReport((r) => { r.extra_tips = { section_name: '追加の助言', text: '本文 A。' }; })); } catch (e) { unknownErr = String(e); }
    ok(/elith_unknown_section:extra_tips/.test(unknownErr), '③ 対応表に無い章 (extra_tips) は例外で止める');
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
