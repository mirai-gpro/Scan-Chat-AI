/**
 * `npm run verify:report-v2` — V2 経路の検証 (合成データのみ・外部送信なし・サーバ不要)。
 *
 * 実患者データは使わない。ZIP と同じ構成の合成スナップショットを一時ディレクトリに作って通す。
 * LLM はスタブ (`stub-llm.ts`) で、生成・検証・再編集・監査の経路と、固定文へ落ちないことを見る。
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeSyntheticSnapshot, SYN_UID } from './synthetic';
import { DirSource } from '../../src/lib/report-v2/dir-source';
import { buildInventory } from '../../src/lib/report-v2/inventory';
import { selectData } from '../../src/lib/report-v2/selection';
import { buildEvidenceBundle, parseReferences } from '../../src/lib/report-v2/evidence';
import { checkCoverage, checkDensity, checkText, checkTrendDirection, indexEvidence } from '../../src/lib/report-v2/validate';
import { buildReportBrief } from '../../src/lib/report-v2/brief';
import { geminiImageClient } from '../../src/lib/report-v2/visuals';
import { buildLlmInput, PROMPT_VERSION } from '../../src/lib/report-v2/llm';
import { MAX_REVISIONS } from '../../src/lib/report-v2/generate';
import { walkTexts } from '../../src/lib/report-v2/manuscript';
import { renderReportV2 } from '../../src/lib/report-v2/render';
import { runReportV2 } from '../../src/lib/report-v2/pipeline';
import { L } from '../../src/lib/report-v2/labels';
const escH = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
import { APPROVED, tplSameSeries, tplAiThisTime, tplBring, tplGeneticResult, tplLifestyle, tplNextValues, tplOtherDates, tplWellness } from '../../src/lib/report-v2/approved-fixed';
import { classifyOpenAiError, openAiImageClient, openAiImageUsd } from '../../src/lib/report-v2/openai-image';
import { safeImagePrompt, generatePhotos } from '../../src/lib/report-v2/visuals';
import { fillMissingPhotos, probeDue, runImageProbe, statusAfterPhotos, PROBE_RETRY_MS } from '../../src/lib/report-v2/image-probe';
import { NOTICE_STATUS, PREVIEW_BANNERS } from '../../src/lib/report-v2/notices';
import type { EvidenceText } from '../../src/lib/report-v2/types';
import { stubImageClient, stubTransport, type StubMode } from './stub-llm';
import { checkChart, findImage } from '../../src/lib/report-v2/visuals';
import { buildSyntheticFiles, MemorySource, SYN_REFERENCES_1129 } from '../../src/lib/report-v2/synthetic-fixture';
import { referencesFromSource, rerenderStored, storedSourceKind } from '../../src/lib/report-v2/rerender';
import { checkElithPlacement } from '../../src/lib/report-v2/elith-layout';
import { RENDER_VERSION } from '../../src/lib/report-v2/render';
import { prefixesFor, isSafeRelativeKey } from '../../src/lib/report-v2/source';
import type { CurrentFormat } from '../../src/lib/report-v2/selection';
import { prioritizeBrief, rankTrends } from '../../src/lib/report-v2/brief';
import { bundleFromDocument, checkActionLengths, normalizeStoredDocument, mergeRevision, reviseChapters, CONTENT_REVISION, REVISE_PROMPT_VERSION, PLAN_CHAPTERS_2026_12_07, PLAN_DIET_WORDING_2026_12_08, CURRENT_PLAN, systemFor, reviseSchema, revisionQueue } from '../../src/lib/report-v2/chapter-revise';
import { toRaw } from '../../src/lib/report-v2/manuscript';

let pass = 0; const fails: string[] = [];
const ok = (cond: unknown, name: string) => { if (cond) pass++; else fails.push(name); };
/** Supabase の query builder の最小の代役 (verify 用・メモリ上の行だけ)。 */
function fakeDb(rows: Record<string, any>[]) {
  return { from: () => {
    const f: ((r: Record<string, any>) => boolean)[] = []; let patch: Record<string, any> | null = null; let ins: Record<string, any> | null = null; let desc = false; let lim = Infinity;
    const run = () => {
      if (ins) { const r = { id: `id${rows.length + 1}`, ...ins }; rows.push(r); return [r]; }
      let m = rows.filter((r) => f.every((p) => p(r)));
      if (patch) { m.forEach((r) => Object.assign(r, patch)); return m; }
      m = [...m].sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)) * (desc ? -1 : 1));
      return m.slice(0, lim);
    };
    const like = (v: string, p: string) => new RegExp('^' + p.split('%').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(v);
    const q: any = {
      select: () => q, insert: (o: any) => { ins = o; return q; }, update: (o: any) => { patch = o; return q; },
      eq: (k: string, v: any) => { f.push((r) => r[k] === v); return q; }, not: (k: string) => { f.push((r) => r[k] != null); return q; }, like: (k: string, p: string) => { f.push((r) => like(String(r[k]), p)); return q; },
      in: (k: string, vs: any[]) => { f.push((r) => vs.includes(r[k])); return q; }, order: (_: string, o: { ascending: boolean }) => { desc = !o.ascending; return q; },
      limit: (n: number) => { lim = n; return q; }, maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (res: any) => res({ data: run().map((r) => ({ ...r, rv: r.document?.renderVersion ?? null,
        fv: r.generation?.rerenderFail?.render_version ?? null, fc: r.generation?.rerenderFail?.code ?? null, fx: r.generation?.rerenderFail?.v ?? null,
        tv: r.generation?.rerenderTry?.render_version ?? null, ta: r.generation?.rerenderTry?.at ?? null })), error: null }),
    };
    return q;
  } };
}

const PINS: Partial<Record<CurrentFormat, string>> = {
  HealthCheckupData: '2025_12_25', HealthAgeData: '2025_12_25', Other: '2026_09_02',
  GeneticTestResultData: '2026_10_05', LifestyleQuestionnaireData: '2026_10_05',
};

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'rv2-verify-'));
  try {
    const root = writeSyntheticSnapshot(tmp);
    const src = new DirSource(root);
    const inv = await buildInventory(src);

    // ① 全件台帳
    ok(inv.files.length === 26, `① 全 26 本を台帳化 (実際 ${inv.files.length})`);
    ok(inv.files.filter((f) => f.entry.side === 'output').length === 8, '① 受領 8 本');
    ok(inv.files.filter((f) => f.entry.side === 'input').length === 18, '① 納品 17 本 + 別 UID 1 本');
    ok(new Set(inv.files.map((f) => f.entry.sha256)).size >= 20 && inv.files.every((f) => /^[0-9a-f]{64}$/.test(f.entry.sha256)), '① SHA-256 を全件に付与');
    const gen = inv.files.find((f) => f.entry.kind === 'GeneticTestResultData')!.entry;
    ok(gen.folderDate === '2026_10_05' && gen.internalTestDate === '2023-05-11', '① 遺伝子: フォルダ日と内部検査日を別に保持');
    const life = inv.files.find((f) => f.entry.kind === 'LifestyleQuestionnaireData')!.entry;
    ok(life.internalTestDate === '2026-09-30', '① 問診: 回答日を保持');

    // ② 世代 (再現モード)
    const sel = selectData(inv, { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS });
    ok(sel.generations.map((g) => g.date).join() === '2026_10_05,2026_11_29', '② 受領 2 世代を認識');
    ok(sel.generation === '2026_11_29', '② 再現モードは 11/29 を採用');
    ok(sel.manifest.length === inv.files.length, '② manifest は全ファイルを 1 行ずつ持つ');
    ok(sel.manifest.filter((m) => m.receivedGeneration === '2026_10_05').every((m) => m.selectedRole === 'excluded' && /別の受領世代/.test(m.excludedReason ?? '')), '② 10/05 世代は混用せず理由つきで除外');
    const b = buildEvidenceBundle(inv, sel, { uid: SYN_UID, mode: 'reproduce', synthetic: true });
    ok(b.elithSections.find((s) => s.key === 'abstract')?.text.includes('2026_11_29'), '② 本文は選定世代のもの');
    ok(b.elithSections.every((s) => !s.text.includes('2026_10_05 世代')), '② 旧世代の本文が混ざらない');

    // ③ 通常モード
    const seln = selectData(inv, { uid: SYN_UID, mode: 'normal' });
    ok(seln.generation === '2026_11_29', '③ 通常モード: 揃った最新世代');
    ok(seln.flags.some((f) => f.code === 'input_link_unproven'), '③ 通常モード: 対応未証明を要確認にする');
    ok(seln.flags.some((f) => f.code === 'multiple_generations'), '③ 通常モード: 複数世代を明示');
    ok(seln.current.GeneticTestResultData?.entry.folderDate === '2026_10_05', '③ 通常モード: 世代日以前の最新を候補');

    // ④ 別 UID
    ok(sel.flags.some((f) => f.code === 'client_id_mismatch'), '④ 別 UID を検出');
    ok(!b.facts.some((f) => f.sourceKey.includes('0000000000bb')), '④ 別 UID の値は事実に入らない');
    ok(!b.facts.some((f) => f.value === 9.9), '④ 別 UID の値 (9.9) が紙面候補に無い');

    // ⑤ 重複値
    const g = b.facts.filter((f) => f.domain === 'genetic');
    ok(g.some((f) => f.name === '大腸がん' && f.value === 5), '⑤ カテゴリ付きの大腸がん5倍を優先（見本と一致）');
    ok(g.length === 6 && g.some((f) => f.name === '口腔がん'), '⑤ 他の遺伝子項目は止めない');
    ok(g.every(f => !!f.attrs?.category), '⑤ カテゴリ付きランキングに概要因子を混入させない');
    ok(!b.flags.some((f) => f.code === 'genetic_duplicate_conflict' && f.scope === 'genetic:大腸がん'), '⑤ 別層の概要値4.47倍をカテゴリ付き5倍との競合として扱わない');

    // ⑥ AI 予測は入力どおり
    const ai = b.facts.filter((f) => f.domain === 'ai_prediction');
    ok(ai.length === 6 && ai.find((f) => f.name === '脂質異常症')?.value === 15.9, '⑥ AI 予測は選定ファイルの値そのまま');
    ok(sel.current.Other?.entry.innerKind === 'additional_items', '⑥ 本番の Other.kind=additional_items をAI予測に採用');
    ok(ai.every((f) => f.testDate === '2026-09-02'), '⑥ AI 予測の検査日は内部 test_date');

    // ⑦ 推移
    const ua = b.trends.find((t) => t.kind === 'BloodTestData' && t.name === '尿酸');
    ok(ua && ua.points.map((p) => p.date).join() === '2024-12-22,2025-02-09,2025-05-22,2025-09-11', '⑦ 血液の尿酸 4 回 (年つき・昇順)');
    ok(!b.trends.some((t) => t.points.some((p) => p.date === '2025-12-25') && t.kind === 'BloodTestData'), '⑦ 健診の値を血液系列に混ぜない');

    // ⑧ 検証: 問題を返すだけで文章は変えない
    const ix = indexEvidence(b);
    const hc = b.facts.find((f) => f.name === '空腹時血糖' && f.testDate === '2025-12-25')!;
    const et = (text: string, ids = [hc.factId]): EvidenceText => ({ text, evidenceIds: ids, origin: 'llm', model: 'stub:t', promptVersion: 'x', generatedAt: '2026-12-05T00:00:00Z', round: 0, medicalReviewRequired: true });
    const codes = (text: string, ids?: string[]) => checkText('t', et(text, ids), ix).map((i) => i.code);
    ok(codes(`空腹時血糖は${hc.value}mg/dLでした`).length === 0, '⑧ 根拠どおりの数値は問題なし');
    ok(codes('空腹時血糖は130mg/dLでした').includes('number_not_in_evidence'), '⑧ 根拠に無い数値を検出');
    ok(!codes('1ヶ月続け、週3回・1日2杯までにしましょう').includes('number_not_in_evidence'), '⑧ 助言の期間・回数は数値照合の対象外');
    ok(codes('10年で発症率は25%です').includes('number_not_in_evidence'), '⑧ 年・% は引き続き照合する');
    ok(codes('食事は1200kcal以下に制限しましょう').includes('forbidden_expression'), '⑧ 栄養制限の創作を検出');
    ok(codes('HbA1cの確認を相談しましょう').length === 0, '⑧ HbA1c の 1 は数値扱いしない');
    ok(codes('糖尿病と診断されます').includes('forbidden_expression') && codes('今すぐ受診してください').includes('forbidden_expression'), '⑧ 診断の断定・受診時期の独断を検出');
    ok(codes('<b>強調</b>').includes('markup_or_url'), '⑧ マークアップを検出');
    ok(codes('根拠なし', []).includes('no_evidence') && codes('不明', ['zz-999']).includes('unknown_evidence'), '⑧ 根拠 ID 無し/不明を検出');
    ok(codes('2025年12月25日の空腹時血糖').length === 0 && codes('2025年12月24日の空腹時血糖').includes('date_not_in_evidence'), '⑧ 日付は根拠の検査日と一致させる');
    ok(codes(`空腹時血糖は${hc.value}mg/dLで基準範囲内でした`).includes('range_contradiction'), '⑧ 範囲外を「基準内」と書いたら検出 (意味の不一致)');
    ok(!codes('血圧は基準内に収まっていますが、空腹時血糖などには注意が必要です').includes('range_contradiction'), '⑧ 正常な血圧と異常な血糖を対比しても誤検出しない');
    ok(!codes('空腹時血糖には注意が必要です。一方、血圧は基準内です').includes('range_contradiction'), '⑧ 異常値の後に正常値を示しても誤検出しない');
    ok(codes('（合成）の本文に基づく説明', ['el:abstract']).length === 0, '⑧ Elith 原文の章 (el:) を根拠に引ける');

    // ⑨ LLM 原稿の生成ループ (スタブ。固定文へは決して落ちない)
    const llmInput = buildLlmInput(b);
    const inJson = JSON.stringify(llmInput);
    ok(!inJson.includes(SYN_UID) && !inJson.includes('date/') && !inJson.includes('sha256'), '⑨ LLM 入力に UID・パス・SHA を含めない');
    ok(llmInput.facts.length === b.facts.length, `⑨ LLM 入力は全事実を渡す (間引かない: ${llmInput.facts.length}/${b.facts.length})`);
    ok(llmInput.facts.some((f) => f.range_vs_reference === 'in') && ['ai_prediction', 'genetic', 'lifestyle', 'health_age'].every((d) => llmInput.facts.some((f) => f.domain === d)), '⑨ 正常値・AI予測・遺伝子・問診・ウェルネス年齢も渡す');
    ok(llmInput.elith_sections.every((s, i) => s.text === b.elithSections[i].text), '⑨ Elith 原文は全章を切り詰めずに渡す');
    const base = { uid: SYN_UID, mode: 'reproduce' as const, generation: '2026_11_29', pins: PINS, displayName: 'テスト', synthetic: true, legacyLlmLayout: true, now: () => new Date('2026-12-05T00:00:00Z') };
    const run = (mode: StubMode, extra: Record<string, unknown> = {}) => { const llm = stubTransport(mode); return runReportV2(src, { ...base, llm, ...extra }).then((r) => ({ r, llm })); };

    const { r: rOk, llm: lOk } = await run('ok');
    ok(rOk.generation.status === 'complete_pending_approval' && rOk.html, '⑨ 成功: 検証・監査とも問題なし → 承認待ち');
    ok(lOk.calls.join() === 'generate,audit', '⑨ 成功: 第 1 段 生成 → 第 2 段 監査');
    const texts = walkTexts(rOk.document!.manuscript);
    // ㉑ P0/P1 (2026-12-07): 表紙・敬称・印刷ヘッダー・重要所見の順位・推移の系列・章だけの改訂
    {
      const html = rOk.html!;
      ok(/@page :first \{ margin: 0; \}/.test(html), '㉑ 表紙だけページ余白 0 (ブラウザ印刷の日付・題名ヘッダーを出さない)');
      ok(/class="cover-foot"/.test(html) && /data-cover-pageno/.test(html), '㉑ 表紙のフッター (Welltect・ページ番号) は紙面の中に置く');
      ok(!/@bottom-left/.test(html) && /@bottom-right \{ content: counter\(page/.test(html) && /counter\(pages/.test(html), '㉑ 2 ページ目以降のフッターはページ番号 (NN / NN) だけ (2026-12-16 Wellfort レビュー④: 文言は出さない)');
      for (const nm of ['Tect', 'Tect様', 'Tect様様', 'Tect 様']) {
        const d2 = structuredClone(rOk.document!); d2.patientDisplay.name = nm;
        const h2 = renderReportV2(d2, {});
        ok(h2.includes('>Tect様<') && !/様様/.test(h2), `㉑ 宛名「${nm}」→「Tect様」(保存値は変えない)`);
        ok(d2.patientDisplay.name === nm, '㉑ 宛名の保存値は変えない');
      }
      ok(html.includes(`class="acts-intro">${escH(APPROVED.coverIntro)}`) && /class="acts-intro">[^<]*<span class="elh-sep">[^<]*<\/span><span class="elh" data-elh="abstract">/.test(html), '㉑ 表紙: 承認済みの導入文に続けて Elith の章名を導入欄に出す');
      { // 2026-12-09 最終仕上げ: 見本 p4・p5・p7 の一覧表と注記
        const pg = (t: string) => { const i = html.indexOf(`<h1>${t}</h1>`); return i < 0 ? '' : html.slice(i, html.indexOf('<section class="page', i) >>> 0); };
        const aiP = pg(escH(L.aiTitle)), gnP = pg(escH(L.geneticTitle)), trP = pg(escH(L.trendTitle));
        ok(/class="kv2"><div><b>[^<]+<\/b><span>5\u5e74 [^<]* \uFF0F 10\u5e74 [\d.]+%<\/span>/.test(aiP), '⑰ 見本 p4: 5年・10年の一覧表 (予測データから)');
        ok(aiP.includes(`<b>${escH(L.aiPositionHead)}</b>`) && aiP.includes(escH(APPROVED.aiPositionTail)), '⑰ 見本 p4: 「結果の位置づけ：」の注記 (見本の原文)');
        ok(/class="kv2"><div><b>[^<]+<\/b><span>[\d.]+\u500d/.test(gnP) && gnP.includes(escH(APPROVED.geneticRanking)), '⑰ 見本 p5: 倍率の一覧表と見本どおりの注記');
        ok(trP.includes(`<h3>${escH(L.compareNote)}</h3>`) && trP.includes(escH(tplSameSeries('\u8840\u6db2\u691c\u67fb'))), '⑰ 見本 p7: 「数字を比較するときの注意」(見本の行の骨＋事実)');
      }
      // 受領原稿が無い古い文書だけ LLM 原稿で組む (以下は LLM 組版の確認)
      const llmOnly = (d: typeof rOk.document) => ({ ...structuredClone(d!), elithText: [] as never[], legacyLlmLayout: true });
      ok(renderReportV2(llmOnly(rOk.document), {}).includes('class="acts-intro"'), '㉑ 受領原稿の無い文書: 表紙に 5 つの行動の導入 (LLM の文) を置く');
      const d3 = llmOnly(rOk.document); delete (d3.manuscript as { actionsIntro?: unknown }).actionsIntro;
      ok(!renderReportV2(d3, {}).includes('class="acts-intro"'), '㉑ 導入が無い古い原稿では欄ごと出さない (固定文で埋めない)');
      const d4 = llmOnly(rOk.document); d4.manuscript.diet.fourWeek[0] = { ...d4.manuscript.diet.fourWeek[0], text: `${L.weekN}1${L.weekS}：野菜から食べる。` };
      const h4 = renderReportV2(d4, {});
      ok(!h4.includes(`${L.weekN}1${L.weekS}</b><p>${L.weekN}1${L.weekS}`) && h4.includes(`${L.weekN}1${L.weekS}：野菜から食べる。`), '㉑ 4 週間: 文が「第1週」で始まるときは見出しを重ねない (文は無改変)');
      // 優先度: 視力のような系統外の項目が外れ幅で勝っても、腎機能・尿酸・血糖より後ろ (補足)
      const br0 = buildReportBrief(b);
      const fake = (name: string, dev: number) => ({ factId: `x:${name}`, name, value: 1, unit: null, reference: '', status: 'high' as const, deviation: dev, date: br0.checkupDate, source: 'HealthCheckupData' });
      const brX = prioritizeBrief({ ...br0, keyFindings: [fake('視力（右）', 9), fake('尿酸', 0.1), fake('eGFR', 0.05), fake('HbA1c', 0.02)],
        findingGroups: [{ system: 'other', outOfRange: [fake('視力（右）', 9)], related: [], otherSource: [] }, { system: 'uric_acid', outOfRange: [fake('尿酸', 0.1)], related: [], otherSource: [] }] });
      ok(brX.keyFindings[brX.keyFindings.length - 1].name === '視力（右）' && brX.keyFindings[brX.keyFindings.length - 1].supplementary === true, '㉑ 系統外の項目 (視力) は外れ幅が大きくても補足・最後');
      ok(brX.findingGroups[0].system === 'uric_acid' && brX.findingGroups.at(-1)!.system === 'other', '㉑ 所見グループも系統のある方が先');
      ok(JSON.stringify(prioritizeBrief(brX).keyFindings.map((i) => i.name)) === JSON.stringify(brX.keyFindings.map((i) => i.name)), '㉑ 優先度付けは冪等 (保存済みの brief に何度掛けても同じ)');
      const tr = rankTrends(brX, [{ name: '総タンパク' }, { name: 'アルブミン' }, { name: 'HbA1c' }, { name: '尿酸' }]);
      ok(tr[0].name === '尿酸' && tr[1].name === 'HbA1c', '㉑ 推移の系列は重要所見と同じ項目を先に (尿酸・HbA1c)');
      const brF = buildReportBrief(b);
      ok(brF.keyFindings.every((i, k, a) => k === 0 || (a[k - 1].priority ?? 0) >= (i.priority ?? 0)), '㉑ 生成時の brief も優先度順');
      // 章だけの改訂: LLM の返した文だけが差し替わり、他の文は 1 文字も変わらない
      const prev = rOk.document!.manuscript;
      const rawPrev = toRaw(prev) as Record<string, any>;
      const fixPath = 'summary.lead';
      const chapters = { actions: rawPrev.actions, actionsIntro: { text: '続けたい習慣は続け、確かめたい値は記録しましょう。', evidence_ids: prev.actions[0].title.evidenceIds },
        diet: { fourWeek: rawPrev.diet.fourWeek }, exercise: { activities: rawPrev.exercise.activities }, trends: rawPrev.trends };
      const meta = { model: 'stub:rev', promptVersion: REVISE_PROMPT_VERSION, generatedAt: '2026-12-07T00:00:00.000Z', round: 1 };
      const mr = mergeRevision(prev, { chapters, wording_fixes: [
        { path: fixPath, problem: 'honorific', text: prev.summary.lead.text + 'X', evidence_ids: prev.summary.lead.evidenceIds },
        { path: 'nope.path', problem: 'homophone', text: 'Y', evidence_ids: [] },
        { path: 'diet.fourWeek[0]', problem: 'homophone', text: 'Z', evidence_ids: [] }] }, meta, PLAN_CHAPTERS_2026_12_07);
      ok(mr.manuscript.summary.lead.text === prev.summary.lead.text + 'X' && mr.manuscript.summary.lead.model === 'stub:rev', '㉑ 改訂: 表記の直しは LLM の文をそのまま差し込み、生成履歴を付け直す');
      ok(mr.rejectedFixes.length === 2 && mr.rejectedFixes.some((r) => r.reason === 'unknown_path') && mr.rejectedFixes.some((r) => r.reason === 'inside_rewritten_chapter'), '㉑ 改訂: 存在しない位置・書き直し対象の章への直しは採らない');
      const untouched = walkTexts(prev).filter(({ path }) => path !== fixPath && !/^(diet\.fourWeek|exercise\.activities|trends|actions)/.test(path));
      const after = new Map(walkTexts(mr.manuscript).map(({ path, t }) => [path, t]));
      ok(untouched.every(({ path, t }) => after.get(path) === t || after.get(path)?.text === t.text && after.get(path)?.model === t.model), `㉑ 改訂: 対象外の文 (${untouched.length}) は 1 文字も変わらない`);
      ok(prev.summary.lead.text === rOk.document!.manuscript.summary.lead.text && !('actionsIntro' in prev && prev.actionsIntro?.text === chapters.actionsIntro.text), '㉑ 改訂: 元の原稿 (保存済みの行) は書き換えない');
      // reviseChapters の通し (スタブ LLM)
      const transport = { model: 'stub:rev', calls: 0, async generate(_s: string, user: string) { this.calls++; const j = JSON.parse(user); ok(j.task === 'revise_chapters' && j.previous_manuscript && j.input.chapter_briefs, '㉑ 改訂の入力に前回原稿と章ごとの重要情報'); return JSON.stringify({ chapters, wording_fixes: [] }); } };
      const docR = structuredClone(rOk.document!);
      const bR = await bundleFromDocument(docR, src);
      ok(bR.elithSections.length === b.elithSections.length && bR.facts.length === b.facts.length, '㉑ 改訂の検証用の束: 事実と Elith 原文を保存済み文書と受領本文から組み直す');
      const rr = await reviseChapters(docR, bR, transport, undefined, PLAN_CHAPTERS_2026_12_07);
      ok(!!rr.manuscript && rr.unresolved.length === 0 && transport.calls === 1, `㉑ 改訂: 問題が無ければ 1 回で終わる (未解決 ${rr.unresolved.map((u) => u.code).join(',')})`);
      ok(/programTrendChart\(doc, t\.name, t\.kind\)/.test(readFileSync(join(process.cwd(), 'src/lib/report-v2/render.ts'), 'utf8'))
        && /x\.name === series && x\.kind === kind/.test(readFileSync(join(process.cwd(), 'src/lib/report-v2/visuals.ts'), 'utf8')), '㉑ 推移の既定グラフは同じ検査種別の系列だけ (健診と血液検査の同名項目を混ぜない)');
      {
        let n = 0;
        const flaky = { model: 'stub:rev', async generate(_s: string, u: string) { n++; return n === 1 ? '{"chapters": {"actionsIntro": {"text": "壊れ' : JSON.stringify({ chapters, wording_fixes: [] }); } };
        const rf = await reviseChapters(structuredClone(docR), bR, flaky, undefined, PLAN_CHAPTERS_2026_12_07);
        ok(!!rf.manuscript && n === 2 && rf.rounds.some((x) => !x.ok && x.kind === 'revise_chapters'), '㉑ 改訂: 壊れた JSON の応答はやり直す (形をプロンプトに書く方式で)');
      }
      ok(/task === 'audit' \|\| task === 'revise_chapters'/.test(readFileSync(join(process.cwd(), 'src/lib/report-v2/llm.ts'), 'utf8')), '㉑ 章の改訂は Gemini に JSON の形を強制させる');
      {
        const old = JSON.parse(JSON.stringify(rOk.document!));
        delete old.lifestyle; delete old.audit; delete old.trends; delete old.manuscript.diet.menus;
        const keep = JSON.stringify(old.manuscript.summary);
        normalizeStoredDocument(old);
        let fine = true;
        try { const bo = await bundleFromDocument(old, src); await reviseChapters(old, bo, transport, undefined, PLAN_CHAPTERS_2026_12_07); renderReportV2(old, {}); } catch { fine = false; }
        ok(fine && JSON.stringify(old.manuscript.summary) === keep && Array.isArray(old.manuscript.diet.menus) && old.manuscript.diet.menus.length === 0,
          '㉑ 改訂: 欄の欠けた古い保存文書でも落ちない (空で補うだけ・文は変えない)');
      }
      {
        const mm = structuredClone(rOk.document!.manuscript);
        mm.actions[0] = { ...mm.actions[0], title: { ...mm.actions[0].title, text: 'あ'.repeat(20) } };
        ok(checkActionLengths(mm).some((i) => i.path === 'actions[0].title') && checkActionLengths(rOk.document!.manuscript).length === 0, '㉑ 表紙の行動の見出しが長ければ改訂で直させる (文は直さない)');
        const P = readFileSync(join(process.cwd(), 'src/pages/../lib/report-v2/render.ts'), 'utf8');
        ok(/main\.map\(\(c\) => cardOf\(c, false\)\)\.join\(''\)\}\$\{supp\.map/.test(P), '㉑ 補足の所見は主要所見と同じ格子 (空いた枠を埋め、次のページへこぼさない)');
      }
      {
        const cr2 = readFileSync(join(process.cwd(), 'src/lib/report-v2/chapter-revise.ts'), 'utf8');
        const fv = cr2.slice(cr2.indexOf('export async function fillVisualsOnce'));
        ok(/if \(Array\.isArray\(r\.ch\)\) continue;/.test(fv) && /generateVisuals\(doc,/.test(fv) && !/generateManuscript|reviseChapters/.test(fv), '㉑ 写真・グラフの後追い: visuals が無い表示中の版だけ・文章は作り直さない');
        ok(/source_key: newKey/.test(fv) && /missing\.length \? 'needs_review'/.test(fv), '㉑ 写真・グラフの後追い: 新しい行に保存・写真が欠ければ needs_review');
        const wk3 = readFileSync(join(process.cwd(), 'src/pages/api/cron/report-v2-worker.ts'), 'utf8');
        ok(/gate\.ok\s*\n?\s*\?\s*await fillVisualsOnce/.test(wk3), '㉑ 写真・グラフの後追いは Gemini の事前確認が 200 のときだけ');
      }
      ok(typeof CONTENT_REVISION === 'string' && CONTENT_REVISION.length > 0, '㉑ 改訂の版がある');
      {
        // 2026-12-08 Wellfort レビュー: 食事の「見直したいこと」「すでに良い習慣」の 2 か所だけを書き直す
        const P2 = PLAN_DIET_WORDING_2026_12_08;
        ok(CURRENT_PLAN === P2 && CONTENT_REVISION === P2.version, '㉒ いま適用する改訂は食事の 2 か所 (版が上がり、改訂済みの報告書ももう一度対象になる)');
        const sys = systemFor(P2);
        ok(/diet\.focus/.test(sys) && /ましょう/.test(sys) && /diet\.good/.test(sys) && /バランス/.test(sys) && !/diet\.fourWeek …|exercise\.activities …|actions …/.test(sys) && /wording_fixes: 今回は使わない/.test(sys),
          '㉒ 改訂の指示は対象の 2 か所だけ (未来形の呼びかけ・何のことか明示) で、他の章・表記直しを頼まない');
        const sch = reviseSchema(P2) as any;
        ok(JSON.stringify(Object.keys(sch.properties.chapters.properties)) === '["diet"]'
          && JSON.stringify(Object.keys(sch.properties.chapters.properties.diet.properties)) === '["focus","good"]', '㉒ 改訂で返させる形は diet.focus と diet.good だけ');
        const ev = prev.diet.focus[0].evidenceIds;
        const raw2 = { chapters: { diet: {
          focus: prev.diet.focus.map((t, i) => ({ text: `見直し${i}を取り入れましょう。`, evidence_ids: t.evidenceIds })),
          good: prev.diet.good.map((t, i) => ({ text: `良い習慣${i}を続けている。`, evidence_ids: t.evidenceIds.length ? t.evidenceIds : ev })) } },
          wording_fixes: [{ path: 'summary.lead', problem: 'honorific', text: 'X', evidence_ids: ev }] };
        const m2 = mergeRevision(prev, raw2, meta, P2);
        ok(m2.manuscript.diet.focus.every((t, i) => t.text === `見直し${i}を取り入れましょう。` && t.model === 'stub:rev') && m2.manuscript.diet.good.every((t, i) => t.text === `良い習慣${i}を続けている。`),
          '㉒ 食事の 2 か所は LLM の文をそのまま差し込む');
        ok(m2.rejectedFixes.some((r) => r.reason === 'wording_fixes_not_in_plan') && m2.manuscript.summary.lead.text === prev.summary.lead.text, '㉒ この改訂では他の文への表記直しを採らない');
        const after2 = new Map(walkTexts(m2.manuscript).map(({ path, t }) => [path, t]));
        const others = walkTexts(prev).filter(({ path }) => !/^diet\.(focus|good)\[/.test(path));
        ok(others.length > 50 && others.every(({ path, t }) => after2.get(path) === t || after2.get(path)?.text === t.text && after2.get(path)?.model === t.model),
          `㉒ 対象外の文 (${others.length}) は 1 文字も変わらない (4 週間・運動・行動も含む)`);
        let seenSys = '';
        const tp = { model: 'stub:rev', async generate(sysIn: string) { seenSys = sysIn; return JSON.stringify(raw2); } };
        const r2 = await reviseChapters(structuredClone(docR), bR, tp);
        ok(!!r2.manuscript && JSON.stringify(r2.changed) === '["diet.focus","diet.good"]' && /diet\.good/.test(seenSys) && !/exercise\.activities …/.test(seenSys),
          `㉒ 既定の改訂は食事の 2 か所だけを変える (未解決 ${r2.unresolved.map((u) => u.code).join(',')})`);
      }
      {
        // 改訂の進み具合: 受領ごとに表示中の 1 行で数え、3 回失敗した受領は飛ばして後ろへ進む
        const CR = CONTENT_REVISION;
        const rows = [
          { id: '1', diagnostic_user_id: 'u1', source_key: `revised:${CR}:output/user/u1/date/2026_11_01/`, status: 'ready', cr: CR, ma: [] },
          { id: '2', diagnostic_user_id: 'u1', source_key: 'output/user/u1/date/2026_11_01/', status: 'ready', cr: null, ma: [] },
          { id: '3', diagnostic_user_id: 'u2', source_key: 'output/user/u2/date/2026_11_02/', status: 'ready', cr: 'old', ma: [] },
          { id: '4', diagnostic_user_id: 'u3', source_key: 'revised:old:output/user/u3/date/2026_11_03/', status: 'needs_review', cr: 'old', ma: [] },
          { id: '5', diagnostic_user_id: 'u4', source_key: 'output/user/u4/date/2026_11_04/', status: 'ready', cr: null, ma: null },
        ];
        const tried = [{ source_key: `revised:${CR}:output/user/u2/date/2026_11_02/`, status: 'failed', attempt_count: 3 }];
        const chain = (result: unknown): any => new Proxy(() => {}, { get: (_t, k) => k === 'then' ? (res: (v: unknown) => void) => res(result) : () => chain(result) });
        let call = 0;
        const fdb = { from: () => chain(call++ === 0 ? { data: rows, error: null } : { data: tried, error: null }) };
        const qq = await revisionQueue(fdb as any);
        ok(qq.ok && qq.counts.receipts === 3 && qq.counts.done === 1 && qq.counts.gaveUp === 1 && qq.counts.pending === 1 && qq.pending[0].id === '4',
          `㉒ 改訂の進み具合: 受領ごとに 1 件・済み/残り/諦めを数え、諦めた受領で止まらず次へ (${JSON.stringify(qq.counts)})`);
      }
      ok(/diet\.focus[^']*ましょう/.test(readFileSync(join(process.cwd(), 'src/lib/report-v2/llm.ts'), 'utf8')), '㉒ 新しく作る報告書も「見直したいこと」は「〜ましょう」・良い習慣は何のことか明示');
      const wk2 = readFileSync(join(process.cwd(), 'src/pages/api/cron/report-v2-worker.ts'), 'utf8');
      ok(/gate\.ok\s*\n?\s*\?\s*await reviseStoredOnce/.test(wk2), '㉑ 章の改訂は Gemini の事前確認が 200 のときだけ走る');
      const pv = readFileSync(join(process.cwd(), 'src/lib/report-v2/pick-version.ts'), 'utf8');
      ok(/revised:%:\$\{key\}/.test(pv), '㉑ 表示は改訂した版も同じ受領の版として選ぶ');
      const cr = readFileSync(join(process.cwd(), 'src/lib/report-v2/chapter-revise.ts'), 'utf8');
      ok(/insert\(\{ diagnostic_user_id: target\.diagnostic_user_id, source_key: newKey/.test(cr) && !/\.update\([^)]*\)\.eq\('id', target\.id\)/.test(cr), '㉑ 改訂は新しい行に保存し、元の行は書き換えない');
    }
    {
      const m = structuredClone(rOk.document!.manuscript);
      ok(!checkDensity(m).some((i) => i.code === 'too_dense'), '⑨ 1か月プランの見出しが短ければ too_dense なし');
      m.diet.weekly[0] = { ...m.diet.weekly[0], text: 'あ'.repeat(60) };
      ok(checkDensity(m).some((i) => i.code === 'too_dense' && i.path === 'diet.weekly[0]'), '⑨ 1か月プランの見出しが長すぎると too_dense (公開は止めない)');
    }
    ok(texts.length > 80 && texts.every(({ t }) => t.origin === 'llm' && t.model === 'stub:ok' && t.promptVersion === PROMPT_VERSION && t.generatedAt === '2026-12-05T00:00:00.000Z' && t.evidenceIds.length > 0 && t.medicalReviewRequired), `⑨ 全文章 (${texts.length}) に origin=llm・モデル・プロンプト版・生成時刻・根拠`);
    ok(rOk.generation.inputCoverage.facts === b.facts.length && rOk.generation.inputCoverage.elithSections.length === b.elithSections.length, '⑨ 入力の内訳を生成履歴に残す');

    for (const mode of ['no_response', 'unparsable'] as const) {
      const { r, llm } = await run(mode);
      ok(r.generation.status === 'generation_failed' && r.html === null && r.document === null, `⑨ ${mode}: 生成未完了・紙面を作らない (固定文へ落ちない)`);
      ok(llm.calls.length === 1 + MAX_REVISIONS && llm.calls.every((c) => c === 'generate'), `⑨ ${mode}: 上限まで LLM に生成し直させる`);
    }
    const { r: rFix } = await run('fabricate_then_fix');
    ok(rFix.generation.status === 'complete_pending_approval' && rFix.generation.rounds.map((x) => `${x.kind}:${x.ok}`).join() === 'generate:false,revise:true,audit:true', '⑨ 根拠の無い数値 → LLM に返して再編集 → 解消');
    ok(rFix.generation.rounds[0].issues.some((i) => i.code === 'number_not_in_evidence') && !rFix.html!.includes('250'), '⑨ 再編集後の原稿に誤りが残らない');
    ok(walkTexts(rFix.document!.manuscript).every(({ t }) => t.round === 1), '⑨ 再編集で書かれた文は回 (round) を持つ');

    const { r: rBad } = await run('fabricate_always');
    ok(rBad.generation.status === 'needs_review' && rBad.generation.unresolved.some((i) => i.code === 'number_not_in_evidence'), '⑨ 直らない → 管理者要確認 (未解決を記録)');
    ok(!!rBad.document?.manuscript.summary.improvements[0]?.text.includes('250'), '⑨ 不合格の文を黙って消さない (原稿はそのまま・公開不可)');
    ok(rBad.html!.includes(PREVIEW_BANNERS.needsReview), '⑨ 要確認の紙面には公開不可の帯');
    ok(rBad.generation.unresolved.some((i) => i.code === 'audit_not_run'), '⑨ 検証が解消しないまま監査済みと扱わない');

    for (const [mode, code] of [['missing_chapter', 'count_out_of_range'], ['unknown_evidence', 'unknown_evidence'], ['semantic_mismatch', 'range_contradiction'], ['audit_flags', 'contradiction'], ['audit_unavailable', 'audit_unavailable']] as const) {
      const { r } = await run(mode);
      ok(r.generation.status === 'needs_review' && r.generation.unresolved.some((i) => i.code === code), `⑨ ${mode}: 要確認 (${code})`);
    }
    const { r: rAud } = await run('audit_once');
    ok(rAud.generation.status === 'complete_pending_approval' && rAud.generation.rounds.map((x) => x.kind).join() === 'generate,audit,revise,audit', '⑨ 監査の指摘 → 再編集 → 再検証 → 再監査');

    const { r: rReal, llm: lReal } = await run('ok', { synthetic: false });
    ok(rReal.generation.status === 'generation_failed' && rReal.generation.error === 'real_patient_data_not_approved' && lReal.calls.length === 0 && rReal.html === null, '⑨ 実患者データは LLM に送らず、固定文でも組まない');
    const rNone = await runReportV2(src, { ...base, llm: null });
    ok(rNone.generation.status === 'generation_failed' && rNone.html === null, '⑨ LLM が無ければ生成未完了 (固定文で組まない)');

    // ⑩ 紙面 (スタブ原稿)
    const r = (await run('ok', { displayName: '<script>alert(1)</script>様' })).r;
    const html = r.html!;
    ok(!html.includes('<script>alert') && html.includes('&lt;script&gt;'), '⑩ 氏名をエスケープ');
    ok(!/様様/.test(html), '⑩ 「様」を二重に付けない');
    ok(html.includes(PREVIEW_BANNERS.stub), '⑩ スタブ原稿には検証用の帯');
    const escT = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    // 受領原稿が無い文書は LLM 原稿の全文を載せる。受領原稿がある文書は、受領原稿のある章に LLM の言い換えを並べない。
    const htmlLlm = renderReportV2({ ...r.document!, elithText: [], legacyLlmLayout: true }, {});
    const shownTexts = walkTexts(r.document!.manuscript);
    const missing = shownTexts.filter(({ t }) => t.text && !htmlLlm.includes(escT(t.text)));
    ok(missing.length === 0, `⑩ 受領原稿の無い文書: LLM 原稿の全文が無改変で紙面に載る (欠け ${missing.length}: ${missing.slice(0, 3).map((x) => x.path).join(',')})`);
    const dupLlm = [...r.document!.manuscript.summary.strengths, ...r.document!.manuscript.diet.focus]
      .filter((t) => t.text && html.includes(escT(t.text)));
    ok(dupLlm.length === 0, `⑩ 受領原稿のある章に LLM の言い換えを並べない (${dupLlm.length})`);
    // 2026-12-09 最終仕様 (上書き): 受領原稿のある紙面には LLM の個別文を載せない。見本の常設枠は空欄の記入欄として残す
    const mm = r.document!.manuscript;
    const framed = [...mm.diet.good, ...mm.exercise.good, ...mm.exercise.improve, ...mm.sleep.keep, ...mm.sleep.improve].filter((t) => t.text);
    ok(framed.length > 0 && framed.every((t) => !html.includes(escT(t.text))), `⑩ 最終仕様: 原稿があっても常設枠に LLM の文を載せない (${framed.length} 件とも非表示)`);
    { // 最終仕様の完成条件「不要な LLM 個別文 0」: 原稿があっても Elith 配置の紙面には LLM の文を 1 件も載せない (短い語の偶然一致は除く)
      const body = html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '');
      // 承認済み固定文・定型テンプレート (approved-fixed.ts) と同じ形の文は LLM の漏れではない (偶然の一致) ので除く
      const tplRes = [tplBring('\u0000', '\u0001'), tplNextValues(['\u0000']), tplWellness('\u0000', '\u0001'), tplOtherDates(['\u0000']), tplLifestyle('\u0000'), tplAiThisTime('\u0000', 1), tplGeneticResult('\u0000', 1, true), tplGeneticResult('\u0000', 1, false)]
        .map((x) => new RegExp('^' + x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/1/g, '\\d+').replace(/[\u0000\u0001]/g, '.+') + '$'));
      const approvedTexts = new Set(Object.values(APPROVED).flatMap((v) => typeof v === 'string' ? [v] : Array.isArray(v) ? v : Object.values(v as Record<string, string>)));
      const isFixed = (x: string) => approvedTexts.has(x) || tplRes.some((re) => re.test(x));
      const leaked = walkTexts(r.document!.manuscript).filter(({ t }) => t.text && t.text.length >= 12 && !isFixed(t.text) && body.includes(escT(t.text)));
      ok(leaked.length === 0, `⑩ 最終仕様: Elith 配置の紙面に LLM の原稿文が 0 件 (載っていた ${leaked.length}: ${leaked.slice(0, 3).map((x) => x.path).join(',')})`);
    }
    { // 2026-12-09 追加指示: 見本の情報表示欄は記入欄にしない。Elith 原文の再掲 (data-elc) か、未充足 (data-unfilled) として枠を残す
      const heads = ['\u3059\u3067\u306b\u826f\u3044\u7fd2\u6163', '\u65e2\u306b\u3067\u304d\u3066\u3044\u308b\u3053\u3068', '\u6539\u5584\u3057\u305f\u3044\u3053\u3068'];
      ok(heads.every((h) => !html.includes(`<h3>${h}</h3><div class="lines">`)), '⑩ 追加指示: 見本の情報表示欄は記入欄にしない');
      ok(heads.every((h) => !html.includes(`<h3>${h}</h3>`) || new RegExp(`<h3>${h}</h3>(?:<ul[^>]*><li[^>]*data-elc|<p[^>]*data-el[kc])`).test(html)), '⑩ 強調・空欄: 情報表示欄は Elith 原文があるときだけ出し、中身の無い枠は出さない');
    }
    const visible = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ');
    for (const w of ['S3', 'JSON', 'Elith', SYN_UID, 'report_text', 'needs_review', 'fact_id', 'stub:ok']) ok(!visible.includes(w), `⑩ 顧客の紙面に「${w}」を出さない`);
    for (const h of ['今月から始める', '今回の結果のポイント', 'AI疾病予測', '遺伝子検査', '気になる数値', '検査値の推移', '行動チェックシート① 食事', '参考資料']) ok(html.includes(h), `⑩ 章「${h}」がある`);
    ok(htmlLlm.includes('メニュー例'), '⑩ 章「メニュー例」がある (受領原稿にメニューが無い合成データは LLM 組版で確認)');
    const order = ['今回の結果のポイント', 'AI疾病予測｜', '遺伝子検査｜', '気になる数値と'].map((h) => html.indexOf(h));
    ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), '⑩ 結果のポイント → AI予測 → 遺伝子 → 数値と行動 の順');
    ok(html.includes('2024/12/22'), '⑩ 推移の日付に年を出す');
    ok(html.includes('href="https://www.mhlw.go.jp/"') && visible.includes('https://www.mhlw.go.jp/'), '⑩ 参考資料は資料名と URL を読める形で出し、HTML ではリンクにする');
    ok(!html.includes('（試作版・医学的内容確認前）'), '⑩ フッターに試作版の文言を出さない (2026-12-16 Wellfort レビュー④・未承認は公開しないことで担保)');
    ok(!/checked|✓/.test(html), '⑩ チェック欄は空欄 (実施を捏造しない)');
    const shown = [...html.matchAll(/<span class="bv">([\d.]+)%<\/span>/g)].map((m) => Number(m[1]));
    ok(shown.length === 5 && shown.every((n) => ai.some((f) => f.value === n)), '⑩ AI 予測の表示値は事実と一致 (上位 5)');
    ok(shown.join() === [...shown].sort((x, y) => y - x).join(), '⑩ 並びはコードで降順');
    ok(r.document!.manuscript.diet.menus.length === (htmlLlm.match(/class="menu"/g) ?? []).length, '⑩ メニュー例は LLM が書いた件数だけ (固定の献立を足さない)');
    let threw = false; try { renderReportV2({ ...r.document!, generation: { ...r.generation, status: 'generation_failed' } }); } catch { threw = true; }
    ok(threw, '⑩ 生成未完了の文書は描かない');

    // ⑪ 材料が無い章は出さない
    const noAi = (await run('ok', { pins: { ...PINS, Other: '1999_01_01' } })).r;
    ok(!noAi.html!.includes('AI疾病予測｜') && noAi.html!.includes('遺伝子検査｜'), '⑪ AI 予測が無い回はその章だけ出さない');

    // ⑭ 静的確認: プログラムは顧客向けの文章を書かない
    const DIR = 'src/lib/report-v2';
    const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:\\])\/\/[^'"`\n]*$/gm, '$1');
    const JP = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
    for (const f of ['render.ts', 'compose.ts', 'pipeline.ts']) {
      const code = strip(readFileSync(join(DIR, f), 'utf8'));
      ok(!JP.test(code), `⑭ ${f} に日本語の文字列が無い (文章はラベル・注意書き・LLM 原稿からだけ)`);
    }
    const allSrc = readdirSync(DIR).filter((f) => f.endsWith('.ts')).map((f) => [f, readFileSync(join(DIR, f), 'utf8')] as const);
    ok(allSrc.every(([, c]) => !/function templateTextPlan|approved_template|from '\.\/catalog'/.test(strip(c))), '⑭ 固定文で組む処理 (templateTextPlan・catalog) が無い');
    ok(!existsSync(join(DIR, 'catalog.ts')), '⑭ 固定の献立・運動・助言の文例 (catalog.ts) を置かない');
    ok(allSrc.every(([, c]) => !/stub-llm/.test(c)), '⑭ src からスタブを import しない');
    ok(!/fallback|template/i.test(strip(readFileSync(join(DIR, 'pipeline.ts'), 'utf8'))), '⑭ pipeline に固定文フォールバックが無い');
    const longLabels = Object.entries(L).filter(([key, v]) => v.includes('。') || (v.length > 32 && key !== 'poweredBy'));
    ok(longLabels.length === 0, `⑭ 画面ラベルは文ではない (「。」なし・32 字以内: ${longLabels.map(([k]) => k).join(',')})`);
    ok(NOTICE_STATUS === 'pending_approval', '⑭ 注意書きは承認待ちとして扱う');

    // ⑫ 取得範囲
    const pf = prefixesFor(SYN_UID);
    ok(pf.output === `output/user/${SYN_UID}/` && pf.input === `user/${SYN_UID}/`, '⑫ S3 は 2 プレフィックス全体 (日付で絞らない)');
    let bad = false; try { prefixesFor('../x'); } catch { bad = true; }
    ok(bad, '⑫ UUID 以外の uid を拒否');
    ok(!isSafeRelativeKey('../a') && !isSafeRelativeKey('/a') && isSafeRelativeKey('date/2026_11_29/a.json'), '⑫ 相対キーの .. と絶対パスを拒否');
    ok(parseReferences('1. 厚生労働省「A」 https://x.example/a\n2. 文部科学省「B」').map((x) => x.url).join() === 'https://x.example/a,', '⑫ 参考資料 URL は本文にあるものだけ');

    // ⑮ 写真・グラフ (LLM が設計・画像モデルが生成。値はプログラムが事実と照合)
    {
      const pool = [
        { fact_id: 'a1', label: '大腸がん', value: 12.5, unit: '%', date: '2026-09-02', ref_low: null, ref_high: null, secondary: 6 },
        { fact_id: 'a2', label: '胃がん', value: 8, unit: '%', date: '2026-09-02', ref_low: null, ref_high: null, secondary: 4 },
        { fact_id: 'a3', label: '肺がん', value: 3, unit: '%', date: '2026-09-02', ref_low: null, ref_high: null, secondary: 1 },
      ];
      const good = { slot: 'ai', type: 'hbar', title: '10年発症率の上位', caption: '大腸がんが12.5%で最も高い。',
        items: [{ fact_id: 'a1', label: '大腸がん', value: 12.5 }, { fact_id: 'a2', label: '胃がん', value: 8 }] };
      ok(checkChart(good, pool).issues.length === 0, '⑮ 事実どおりのグラフ設計は通る');
      ok(checkChart({ ...good, items: [{ fact_id: 'a1', label: '大腸がん', value: 13 }] }, pool).issues.some((i) => /value/.test(i)), '⑮ 値の書き換えを検出');
      ok(checkChart({ ...good, items: [{ fact_id: 'a1', label: '胃がん', value: 12.5 }] }, pool).issues.some((i) => /label/.test(i)), '⑮ 項目名の取り違えを検出');
      ok(checkChart({ ...good, items: [{ fact_id: 'zz', label: 'x', value: 1 }] }, pool).issues.some((i) => /candidate/.test(i)), '⑮ 候補に無い事実を検出');
      ok(checkChart({ ...good, items: [{ fact_id: 'a2', label: '胃がん', value: 8 }, { fact_id: 'a1', label: '大腸がん', value: 12.5 }] }, pool).issues.some((i) => /order/.test(i)), '⑮ 並び順 (順位) の誤りを検出');
      ok(checkChart({ ...good, items: [{ fact_id: 'a1', label: '大腸がん', value: 12.5 }, { fact_id: 'a3', label: '肺がん', value: 3 }] }, pool).issues.some((i) => /top/.test(i)), '⑮ 上位でない項目を上位として載せるのを検出');
      ok(checkChart({ ...good, caption: '30%を超える。' }, pool).issues.some((i) => /number 30/.test(i)), '⑮ 説明文の事実に無い数値を検出');
      ok(findImage({ outputs: [{ type: 'image', mime_type: 'image/jpeg', data: 'A'.repeat(300) }] })?.mime === 'image/jpeg'
        && findImage({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'B'.repeat(300) } }] } }] })?.mime === 'image/png', '⑮ 画像応答 (Interactions / generateContent) を読める');
      const vb = buildSyntheticFiles();
      const vr = await runReportV2(new MemorySource(vb), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS,
        displayName: 'x', synthetic: true, llm: stubTransport('ok'), visuals: { imageClient: stubImageClient() } });
      const vis = vr.document?.visuals;
      ok(!!vis && vis.charts.length >= 4 && vis.charts.every((c) => c.origin === 'llm'), '⑮ 合成データで AI予測・遺伝子・推移・基準範囲のグラフを LLM 設計で組む');
      ok(!!vis && Object.keys(vis.images).length === 11 && (vr.html ?? '').includes('data:image/jpeg'), '⑮ 11 枠の画像を生成して紙面に入れる');
      ok(!(vr.html ?? '').includes('elith-full') && checkElithPlacement(vr.document!.elithText ?? [], vr.html ?? '').ok, '⑮ 写真・グラフを入れても見本の紙面に受領原稿を配置 (末尾の全文ページは作らない・ページ数は文章量で増える)');
      const vfail = await runReportV2(new MemorySource(vb), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS,
        displayName: 'x', synthetic: true, llm: stubTransport('ok'), visuals: { imageClient: { generate: async () => { throw new Error('down'); } } } });
      ok(vfail.generation.status === 'needs_review' && vfail.generation.unresolved.some((i) => i.code === 'photos_missing'), '⑮ 写真が 1 枚も作れない回は photos_missing で needs_review (完成扱いにしない)');
      ok(!/data:image\/(jpeg|svg\+xml)/.test(vfail.html ?? ''), '⑮ 写真の代わりに SVG イラストや固定素材を入れない');
      ok(checkChart({ slot: 'trend', type: 'line', title: '尿酸の推移', caption: '', items: [{ fact_id: 't1', label: '2025/12', value: 7 }] },
        [{ fact_id: 't1', label: '尿酸', value: 7, unit: 'mg/dL', date: '2025-12-25', ref_low: null, ref_high: 7, secondary: null }]).issues.length === 0, '⑮ 推移の点は日付ラベルでもよい');
    }

    // ⑯ 重要情報の選定はプログラム (brief.ts)・網羅性と品質は正確性と別に検証 (発注者指示 2026-12-06)
    {
      const vb = buildSyntheticFiles();
      const inv = await buildInventory(new MemorySource(vb));
      const bb = buildEvidenceBundle(inv, selectData(inv, { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS }), { uid: SYN_UID, mode: 'reproduce', synthetic: true });
      const br = buildReportBrief(bb);
      const kn = br.keyFindings.map((i) => i.name);
      ok(kn.length === 4 && ['空腹時血糖', '尿酸', 'eGFR', '総コレステロール'].every((n) => kn.includes(n)), `⑯ 今回の健診の範囲外 4 項目を選ぶ (${kn.join(',')})`);
      ok(br.keyFindings.every((x, i, a) => i === 0 || (a[i - 1].deviation ?? 0) >= (x.deviation ?? 0)), '⑯ 範囲外は外れの大きい順');
      ok(br.keyFindings.every((i) => i.date === '2025-12-25' && i.source === 'HealthCheckupData'), '⑯ 範囲外の値は今回の健診 (日付・出どころ付き)');
      const ua = br.findingGroups.find((g) => g.system === 'uric_acid');
      ok(!!ua && ua.otherSource.some((i) => i.source === 'BloodTestData' && i.date === '2025-09-11') && ua.outOfRange.every((i) => i.source === 'HealthCheckupData'), '⑯ 別の検査 (血液検査の尿酸) は今回の健診と別欄');
      ok(br.trends.some((t) => t.name === '尿酸' && t.source === 'BloodTestData' && t.direction === 'down' && t.first.value === 7.2 && t.last.value === 6.5), '⑯ 推移は同じ検査・同じ項目で最初と最後と向き');
      ok(br.relations.some((r) => r.system === 'uric_acid' && r.theme === 'alcohol') && br.lifestyle.some((a) => a.theme === 'sleep'), '⑯ 検査値と問診の組み合わせ・問診のテーマ分け');
      ok(br.aiTop[0]?.name === '脂質異常症' && br.aiTop.length === 5 && br.geneticTop[0]?.name === '大腸がん' && br.geneticTop[0]?.value === 5 && br.geneticTop.length === 5, '⑯ AI予測・遺伝子の上位 5 件 (遺伝子はカテゴリ付きの行)');
      ok(br.goodItems.length >= 4 && br.chapters.find((c) => c.chapter === 'findings')!.mustCover.length === br.findingGroups.length, '⑯ 良好な値と章ごとの必須項目');
      ok((buildLlmInput(bb) as { chapter_briefs?: unknown }).chapter_briefs !== undefined, '⑯ 章ごとの選定を LLM 入力に渡す');
      for (const md of ['revise_unparsable_once', 'preamble'] as const) {
        const rr = await runReportV2(new MemorySource(vb), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS, displayName: 'x', synthetic: true, legacyLlmLayout: true, llm: stubTransport(md) });
        ok(rr.generation.unresolved.every((x) => x.code === 'photos_missing' || x.code === 'too_thin' || x.code === 'too_dense') && !rr.generation.unresolved.some((x) => x.code === 'revise_failed') && !!rr.document,
          `⑱ ${md}: JSON の前後の文・1 回の JSON 不成立で原稿を失わない (${rr.generation.status} ${rr.generation.unresolved.map((x) => x.code).join(',')})`);
      }
      const rc = await runReportV2(new MemorySource(vb), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS, displayName: 'x', synthetic: true, legacyLlmLayout: true, llm: stubTransport('coverage_then_fix') });
      ok(rc.generation.rounds[0].issues.some((i) => i.code === 'coverage_missing') && rc.generation.status === 'complete_pending_approval', '⑯ 重要項目に触れない章 → coverage_missing → 再編集で解消');
      ok(rc.document && checkCoverage(rc.document.manuscript, br).length === 0, '⑯ 完成原稿は全章の必須項目を扱う');
      const lq = stubTransport('quality_once');
      const rq = await runReportV2(new MemorySource(vb), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS, displayName: 'x', synthetic: true, legacyLlmLayout: true, llm: lq });
      ok(rq.generation.rounds.map((x) => x.kind).join() === 'generate,audit,revise,audit' && rq.generation.rounds[1].issues.some((i) => i.code === 'quality_generic' && i.source === 'llm_quality'), '⑯ 品質レビューの major → 再編集 → 再監査');
      ok(!rq.generation.rounds[1].issues.some((i) => i.code === 'quality_unnatural'), '⑯ 品質の minor は再編集を止めない (記録のみ)');
      ok(!!rq.generation.quality && rq.generation.checks?.coverage === 0 && rq.generation.checks?.accuracy === 0, '⑯ 品質採点と 3 つの検証件数を生成履歴に残す');
      const tiles = (rc.html ?? '').split('class="tile ').length - 1;
      ok(tiles >= 4 && (rc.html ?? '').includes(L.keyCheckupValues), '⑯ タイル・推移ページの範囲外一覧はプログラムの選定から組む');
      ok((rc.html ?? '').includes(rc.html?.includes('data-elk') ? escH(APPROVED.sub.findings) : L.subFindings) && (rc.html ?? '').includes('class="refs"'), '⑯ 見本どおりの説明行と印刷される参考資料ページ');
      // 推移の向きの照合 (実例: 健診の eGFR は上昇しているのに「低下傾向」)
      const tm = JSON.parse(JSON.stringify(rc.document!.manuscript));
      tm.summary.improvements[0] = { ...tm.summary.improvements[0], text: 'eGFRが低下傾向にあるため、腎機能の推移を確認しましょう。' };
      tm.alcoholSmoking.commentary = { ...tm.alcoholSmoking.commentary, text: '毎日の飲酒は尿酸値の上昇が懸念されます。' };
      const td = checkTrendDirection(tm, bb);
      ok(td.some((i) => i.path === 'summary.improvements[0]' && i.code === 'trend_direction_mismatch'), '⑯ 推移と逆の向き (eGFR は上昇なのに低下傾向) を検出');
      ok(!td.some((i) => i.path === 'alcoholSmoking.commentary'), '⑯ 推移でない一般論 (上昇が懸念される) は指摘しない');
      tm.summary.improvements[0] = { ...tm.summary.improvements[0], text: '血液検査の尿酸は下がってきています。' };
      ok(!checkTrendDirection(tm, bb).some((i) => i.path === 'summary.improvements[0]'), '⑯ 推移と同じ向きは指摘しない');
      // 画像: 無料枠 (FreeTier) の 429 なら総当たりせず即停止
      const realFetch = globalThis.fetch; let n = 0;
      globalThis.fetch = (async () => { n++; return new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: '0' }] }] } }), { status: 429 }); }) as typeof fetch;
      try {
        const ic = geminiImageClient('x', ['m1', 'm2', 'm3']);
        const e1 = await ic.generate('p', '1:1').then(() => '', (e) => String(e));
        const e2 = await ic.generate('p', '1:1').then(() => '', (e) => String(e));
        ok(n === 1 && /image_quota_free_tier/.test(e1) && /image_quota_free_tier/.test(e2), `⑯ 画像は無料枠の 429 で即停止し、以後呼ばない (呼び出し ${n} 回)`);
      } finally { globalThis.fetch = realFetch; }
    }

    // ⑬ V1 を変えていない
    const V1 = ['src/lib/report-adapter.ts', 'src/lib/report-model.ts', 'src/lib/report-sections.ts', 'src/lib/report-view.ts',
      'src/lib/report-gate.ts', 'src/lib/report-fingerprint.ts', 'src/lib/report-approval.ts', 'src/lib/elith-intake.ts', 'src/lib/elith-report-ingest.ts', 'src/lib/s3.ts'];
    const BASE = process.env.V1_BASE ?? 'origin/claude/awesome-carson-UeyUZ';
    let hasBase = true;
    try { execFileSync('git', ['rev-parse', '--verify', '-q', BASE], { stdio: 'ignore' }); } catch { hasBase = false; }
    if (!hasBase) console.warn(`⚠ ⑬ 基準 ${BASE} が無いため V1 不変の確認を実行できませんでした (合格扱いにしない)`);
    else {
      let v1Clean = true;
      try { execFileSync('git', ['diff', '--quiet', BASE, '--', ...V1]); } catch { v1Clean = false; }
      ok(v1Clean, `⑬ V1 の本体・承認・取込・S3 を ${BASE} から 1 行も変えていない (報告書の入口は V2 切替対象)`);
      const reportEntry = readFileSync(join(process.cwd(), 'src/pages/report.astro'), 'utf8');
      // V1 廃止 (2026-12-06): サインイン済みは全員 V2 へ。公開スイッチ・legacy=1 で V1 へ戻す口を置かない。
      const v2Route = readFileSync(join(process.cwd(), 'src/pages/report-v2.ts'), 'utf8');
      ok(reportEntry.includes('viewerPathPrefix(viewer)}/report-v2') && !reportEntry.includes("Astro.redirect('/report-v2'") &&
        !reportEntry.includes('REPORT_V2_PUBLIC_ENABLED') && !reportEntry.includes("get('legacy') ===") &&
        !v2Route.includes('REPORT_V2_PUBLIC_ENABLED') && v2Route.includes("['ready']") && v2Route.includes('notReady('),
        '⑬ V1 廃止: /report はサインイン済みを全員 V2 へ送る (代理表示の prefix 付き)・V1 へ戻す口が無い・未作成は準備中');
      const bar = readFileSync(join(process.cwd(), 'src/lib/report-v2/save-bar.ts'), 'utf8');
      const js = readFileSync(join(process.cwd(), 'public/report-v2-print.js'), 'utf8');
      ok(v2Route.includes('saveBarHtml(') && bar.includes('data-save-go') && bar.includes('@media print{.v2bar,.v2steps{display:none') &&
        js.includes('window.print()') && js.includes("(pointer: coarse)") && v2Route.includes("'sha256-") && !/script-src[^;]*unsafe-inline/.test(v2Route),
        '⑬ V2 に「PDF にして保存する」(印刷には出さない)・PC は印刷ダイアログ/スマホは端末の手順・紙面のスクリプトはハッシュで許可 (unsafe-inline にしない)');
      const pick = readFileSync(join(process.cwd(), 'src/lib/report-v2/pick-version.ts'), 'utf8');
      ok(pick.includes("neq('status', 'superseded')") && pick.includes('reproduce:%:${key}') && !/from '\.\/(s3|llm|generate|visuals)/.test(pick),
        '⑬ V2 の版選びは最新受領から作った版だけ (通常・見本再現)・重い依存を引かない');
      {
        // ⑰ 画像は文章と切り離す: probe の間隔・429 の診断・写真だけの再生成 (発注者指示 2026-12-06)
        const now = Date.parse('2026-12-06T12:00:00Z');
        const g = { deployment: 'd1', key_source: 'GEMINI_API_KEY' };
        ok(probeDue(null, 'd1', 'GEMINI_API_KEY', now), '⑰ probe は記録が無ければ 1 回行う');
        ok(!probeDue({ status: 'ready', started_at: new Date(now - 864e5).toISOString(), generation: g }, 'd1', 'GEMINI_API_KEY', now), '⑰ 成功後は同じ配備で probe しない');
        ok(!probeDue({ status: 'failed', started_at: new Date(now - 60000).toISOString(), generation: g }, 'd1', 'GEMINI_API_KEY', now), '⑰ 失敗直後は probe しない (連続リトライしない)');
        ok(probeDue({ status: 'failed', started_at: new Date(now - PROBE_RETRY_MS).toISOString(), generation: g }, 'd1', 'GEMINI_API_KEY', now), '⑰ 失敗後 60 分で 1 回だけ再 probe');
        ok(probeDue({ status: 'failed', started_at: new Date(now - 60000).toISOString(), generation: g }, 'd2', 'GEMINI_API_KEY', now)
          && probeDue({ status: 'failed', started_at: new Date(now - 60000).toISOString(), generation: g }, 'd1', 'GEMINI_IMAGE_API_KEY', now), '⑰ 配備か鍵が変われば待たずに probe');
        ok(statusAfterPhotos([{ code: 'too_thin' }]) === 'complete_pending_approval' && statusAfterPhotos([{ code: 'coverage_missing' }]) === 'needs_review', '⑰ 写真が揃えば助言だけの回は完成に戻る');

        // 429 の診断: quotaId・Tier・プロジェクト番号を記録し、無料枠なら 1 回で止める
        const realFetch = globalThis.fetch; let calls = 0;
        globalThis.fetch = (async () => { calls++; return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'limit: 0 on Free Tier',
          details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_input_token_count',
            quotaId: 'GenerateContentInputTokensPerModelPerMinute-FreeTier', quotaDimensions: { model: 'gemini-3.1-flash-lite-image', location: 'global' } }] },
            { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'RATE_LIMIT_EXCEEDED', metadata: { consumer: 'projects/123456789012', service: 'generativelanguage.googleapis.com' } }] } }), { status: 429 }); }) as typeof fetch;
        const store: Record<string, any>[] = [];
        const hadKey = process.env.GEMINI_API_KEY; process.env.GEMINI_API_KEY = 'k';
        try {
          const ic = geminiImageClient('k', ['gemini-3.1-flash-lite-image', 'gemini-3.1-flash-image']);
          const pr = await runImageProbe(fakeDb(store), ic);
          const row = store.find((r) => String(r.source_key).startsWith('image-probe:'));
          ok(pr.status === 'probe_failed' && row?.status === 'failed' && calls === 1, '⑰ 無料枠の 429 は 1 回で止め、probe を失敗として記録');
          ok(row?.generation?.quota?.consumer_project === 'projects/123456789012' && row?.generation?.quota?.tier === 'free'
            && row?.generation?.quota?.quota_id === 'GenerateContentInputTokensPerModelPerMinute-FreeTier', '⑰ 429 の quotaId・Tier・プロジェクト番号を記録');
          ok(!JSON.stringify(row).includes('"k"') && !JSON.stringify(row).includes('x-goog-api-key'), '⑰ probe の記録に鍵を含めない');
        } finally { globalThis.fetch = realFetch; if (hadKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = hadKey; }

        // ⑱ OpenAI の画像: モデルの切替・同じ失敗で総当たりしない・送る文は一般的な描写だけ
        ok(safeImagePrompt('diet', 'Grilled fish and vegetables on a wooden table') === 'Grilled fish and vegetables on a wooden table', '⑱ 一般的な描写はそのまま送る');
        ok(!/\d|[^\x00-\x7F]|cholesterol/i.test(safeImagePrompt('diet', 'A 56-year-old patient with high LDL cholesterol 160 eats 鮭')), '⑱ 数字・日本語・検査の語を含む指示文は一般描写へ置き換える');
        ok(classifyOpenAiError(401, '{"error":{"code":"invalid_api_key","message":"Incorrect API key"}}').cause === 'authentication'
          && classifyOpenAiError(429, '{"error":{"code":"insufficient_quota","message":"You exceeded your current quota, please check your plan and billing details."}}').cause === 'quota_or_balance'
          && classifyOpenAiError(403, '{"error":{"message":"Your organization must be verified to use the model gpt-image-2."}}').cause === 'organization_verification'
          && classifyOpenAiError(404, '{"error":{"code":"model_not_found","message":"The model does not exist"}}').cause === 'model_unavailable', '⑱ OpenAI の失敗を 認証・残高・組織認証・モデル に分ける');
        ok(openAiImageUsd('gpt-image-2', '1:1', 'medium', { input_tokens: 100, input_tokens_details: { text_tokens: 100, image_tokens: 0 }, output_tokens: 1000 }) === 0.0305, '⑱ gpt-image-2 の費用は usage のトークンから');
        {
          const realFetch2 = globalThis.fetch; const sent: any[] = [];
          const jpeg = Buffer.alloc(400, 1).toString('base64');
          globalThis.fetch = (async (_u: any, init: any) => { const b = JSON.parse(init.body); sent.push(b);
            if (b.model === 'gpt-image-2') return new Response('{"error":{"code":"model_not_found","message":"The model gpt-image-2 does not exist"}}', { status: 404 });
            return new Response(JSON.stringify({ data: [{ b64_json: jpeg }] }), { status: 200 }); }) as typeof fetch;
          try {
            const oc = openAiImageClient('sk-test');
            const r = await generatePhotos(new Map([['diet', 'A 56 year old patient eats salmon'], ['sleep', 'A calm bedroom at night']] as any), oc, 2);
            ok(Object.keys(r.images).length === 2 && sent.filter((b) => b.model === 'gpt-image-2').length === 1 && sent.at(-1).model === 'gpt-image-1.5', '⑱ 使えないモデルは 1 回で外し次のモデルへ');
            ok(sent.every((b) => !/\d{2}|patient/i.test(b.prompt)) && sent.every((b) => b.quality === 'medium'), '⑱ OpenAI へ送る文に年齢・患者の語を含めない (medium)');
            sent.length = 0;
            globalThis.fetch = (async (_u: any, init: any) => { sent.push(JSON.parse(init.body)); return new Response('{"error":{"code":"insufficient_quota","message":"billing"}}', { status: 429 }); }) as typeof fetch;
            const oc2 = openAiImageClient('sk-test');
            const r2 = await generatePhotos(new Map([['diet', 'Salmon'], ['sleep', 'Bedroom'], ['food', 'Vegetables']] as any), oc2, 2);
            ok(Object.keys(r2.images).length === 0 && sent.length === 1, '⑱ 残高不足は 1 回で止める (同じエラーを繰り返さない)');
          } finally { globalThis.fetch = realFetch2; }
        }
        // 写真だけの再生成: 文章は 1 文字も変えず、LLM も呼ばない
        const noImg = await runReportV2(new MemorySource(buildSyntheticFiles()), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29',
          pins: { HealthCheckupData: '2025_12_25', HealthAgeData: '2025_12_25', Other: '2026_09_02', GeneticTestResultData: '2026_10_05', LifestyleQuestionnaireData: '2026_10_05' },
          displayName: 'x', synthetic: true, legacyLlmLayout: true, llm: stubTransport('ok'), visuals: { imageClient: { generate: async () => { throw new Error('429'); } } } });
        const doc = noImg.document!;
        const before = JSON.stringify(doc.manuscript);
        const pristine = structuredClone(doc);
        ok(Object.keys(doc.visuals?.prompts ?? {}).length >= 11 && noImg.generation.status === 'needs_review', '⑰ 写真の指示文を保存し、欠けた回は完成扱いにしない');
        const db2: Record<string, any>[] = [{ id: 'r1', diagnostic_user_id: SYN_UID, source_key: 'synthetic:x:m', status: 'needs_review', started_at: '2026-12-06T00:00:00Z', document: doc, generation: noImg.generation }];
        const noLlm = { generate: async () => { throw new Error('must not call LLM'); } } as any;
        const fr = await fillMissingPhotos(fakeDb(db2), { client: stubImageClient(), llm: noLlm });
        const after = db2[0];
        ok(fr.status === 'photos_filled' && after.status === 'ready' && Object.keys(after.document.visuals.images).length >= 11, '⑰ 欠けた写真だけを埋めて完成に戻す');
        ok(JSON.stringify(after.document.manuscript) === before && after.html?.includes('data:image'), '⑰ 文章は変えずに HTML を組み直す');
        ok((await fillMissingPhotos(fakeDb(db2), { client: stubImageClient(), llm: noLlm })).status === 'photos_complete', '⑰ 揃った回はもう生成しない');
        const db3: Record<string, any>[] = [
          { id: 's1', diagnostic_user_id: SYN_UID, source_key: 'synthetic:y:m', status: 'needs_review', started_at: '2026-12-06T09:00:00Z', document: structuredClone(pristine), generation: noImg.generation },
          { id: 'u1', diagnostic_user_id: 'u-real', source_key: 'output/user/u-real/date/2026_12_07/', status: 'needs_review', started_at: '2026-12-06T08:00:00Z', document: structuredClone(pristine), generation: noImg.generation }];
        const r3 = await fillMissingPhotos(fakeDb(db3), { client: stubImageClient(), llm: noLlm });
        ok(r3.sourceKey === 'output/user/u-real/date/2026_12_07/' && db3[1].status === 'ready' && db3[0].status === 'needs_review', '⑰ 実受領の報告書の写真を合成より先に埋める');
      }
    }

    // ⑲ 参考資料 (受領 report_text.json → references.text をプログラムだけで抽出)
    {
      const files = buildSyntheticFiles();
      const txt = (g: string) => ((files.find((f) => f.relativeKey === `date/${g}/report_text.json`)!.json as any).references.text as string);
      const refs = parseReferences(txt('2026_11_29'));
      ok(refs.length === 11, `⑲ 11 件すべて抽出 (実際 ${refs.length})`);
      ok(refs.map((r) => r.title).join('|') === SYN_REFERENCES_1129.map((r) => r.title).join('|'), '⑲ 順序と資料名が受領本文と一致');
      ok(refs.every((r, i) => r.url === SYN_REFERENCES_1129[i].url), '⑲ 資料名と URL の対応 (別行の「公式参照URL」を落とさない)');
      ok(refs.every((r) => !/公式参照URL|参照した公的情報源/.test(r.title)), '⑲ 資料名に見出し語が残らない');
      const three = parseReferences('1. 資料A\n公式参照URL：https://a.example/x\n\n2. 資料B https://b.example/y。\n3. 資料C');
      ok(three.length === 3 && three[0].url === 'https://a.example/x' && three[1].url === 'https://b.example/y' && three[2].url === null, '⑲ 件数は固定しない・同じ行の URL・URL なしも扱う');
      ok(parseReferences('1. 資料A\n2. s3://bucket/output/user/abc/x.json\n3. 納品JSON の控え').length === 1, '⑲ 内部の S3/JSON パスは参考資料にしない');
      ok(parseReferences('1. 資料A\n本文の説明 https://evil.example/\n2. 資料B').every((r) => r.url === null), '⑲ 公式参照URL でない行の URL を資料へ付けない (補完しない)');
      const g11 = await runReportV2(new MemorySource(files), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS, displayName: '検証', synthetic: true, llm: stubTransport('ok') });
      const g10 = await runReportV2(new MemorySource(files), { uid: SYN_UID, mode: 'reproduce', generation: '2026_10_05', pins: PINS, displayName: '検証', synthetic: true, llm: stubTransport('ok') });
      ok(g11.bundle.references.length === 11 && !g11.bundle.references.some((r) => /旧世代/.test(r.title)), '⑲ 選定世代の 11 件だけ (旧世代を混ぜない)');
      ok(g10.bundle.references.length === 2 && g10.bundle.references.every((r) => /旧世代/.test(r.title)), '⑲ 旧世代を選べば旧世代の 2 件だけ');
      const html = g11.html ?? '';
      const refsPage = html.slice(html.indexOf('data-slot="refs"'));
      // 2026-12-09 P0: 参考資料は受領の references を受領どおり全文で出す (資料名と URL の行がそのまま並ぶ)
      ok(SYN_REFERENCES_1129.every((r) => refsPage.includes(r.title.replace(/&/g, '&amp;'))) && (refsPage.match(/data-elk="references"/g) ?? []).length === 23, '⑲ 最終ページに受領の参考資料を全行 (11 件・余分なし)');
      ok(SYN_REFERENCES_1129.every((r) => refsPage.includes(`href="${r.url}"`)), '⑲ HTML では URL をリンクにする');
      ok(!/s3:\/\/|output\/user\/|\.json/.test(refsPage.replace(/<script>[\s\S]*$/, '')), '⑲ 参考資料に内部パスを出さない');
      // 日本語書体: 自前配信 (外部 CDN なし)・3 書体・読み込みを待ってから改ページを計算
      ok(['NotoSansCJKjp-Regular', 'NotoSansCJKjp-Bold', 'NotoSerifCJKjp-Bold'].every((n) => html.includes(`/fonts/report-v2/${n}.woff2`)
        && existsSync(join(process.cwd(), 'public/fonts/report-v2', `${n}.woff2`))), '⑲ 日本語書体 3 つを @font-face で自前配信');
      ok(!/fonts\.googleapis|fonts\.gstatic|cdn\./i.test(html), '⑲ 外部 CDN の書体を使わない');
      ok(/document\.fonts/.test(html) && /__reportReady/.test(html) && /data-fonts/.test(html), '⑲ 書体の読み込み完了後に改ページを計算し、完了を知らせる');
      ok(!/WenQuanYi|BIZ UDGothic|Hiragino/.test(html), '⑲ 書体を他のフォールバックへ流さない');
      // 保存済みの行を組版だけ作り直す (文章・写真は変えない・参考資料は受領本文から取り直す)
      const old = structuredClone(g11.document!) as any; old.references = old.references.slice(0, 2); old.renderVersion = 'old';
      const manuscriptBefore = JSON.stringify(old.manuscript);
      const rows: Record<string, any>[] = [{ id: 'z1', diagnostic_user_id: SYN_UID, source_key: 'synthetic:z:m', status: 'ready', selected_generation: '2026_11_29', document: old, generation: {}, updated_at: 't0', html: 'x' }];
      const rr = await rerenderStored(fakeDb(rows), { sourceFor: async () => new MemorySource(files) });
      ok(rr[0]?.status === 'rerendered' && rows[0].document.references.length === 11 && rows[0].document.renderVersion === RENDER_VERSION, `⑲ 保存済みの報告書へ 11 件を反映 (${JSON.stringify(rr[0])})`);
      ok(JSON.stringify(rows[0].document.manuscript) === manuscriptBefore && rows[0].html.includes('/fonts/report-v2/'), '⑲ 原稿は変えずに組版だけ作り直す');
      ok((await rerenderStored(fakeDb(rows), { sourceFor: async () => new MemorySource(files) })).length === 0, '⑲ 作り直し済みの行は繰り返さない');
      { // 2026-12-10: 文番号の選択 (LLM) が無い行は作り直しのときに選ぶ。落ちたら版を上げず後でやり直す・原稿が同じなら選び直さない
        const { selectElith } = await import('../../src/lib/report-v2/elith-select');
        const { planElithLayout } = await import('../../src/lib/report-v2/elith-layout');
        const base = structuredClone(g11.document!) as any; base.renderVersion = 'old'; base.elithSelection = null;
        const rowsS: Record<string, any>[] = [{ id: 's1', diagnostic_user_id: SYN_UID, source_key: 'synthetic:s:m', status: 'ready', selected_generation: '2026_11_29', document: structuredClone(base), generation: {}, updated_at: 't0', html: 'x' }];
        const bad = await rerenderStored(fakeDb(rowsS), { sourceFor: async () => new MemorySource(files), select: async () => { throw new Error('503 (stub)'); } });
        ok(bad[0]?.status === 'select_pending' && rowsS[0].document.renderVersion === 'old' && rowsS[0].html === 'x' && !rowsS[0].generation?.rerenderFail && !!rowsS[0].generation?.rerenderTry,
          `⑲ 2026-12-10: 選択の LLM が落ちた行は書き換えず、失敗として記録せず後でやり直す (${JSON.stringify(bad[0])})`);
        rowsS[0].generation = {};
        let calls = 0;
        const sel = async (secs: any) => { calls++; return selectElith(planElithLayout(secs), secs, stubTransport('ok')); };
        const good = await rerenderStored(fakeDb(rowsS), { sourceFor: async () => new MemorySource(files), select: sel });
        ok(good[0]?.status === 'rerendered' && calls === 1 && !!rowsS[0].document.elithSelection && /<mark class="em/.test(rowsS[0].html), '⑲ 2026-12-10: 選択が無い行は作り直しで 1 回だけ選び、紙面に反映する');
        rowsS[0].document.renderVersion = 'old2';
        await rerenderStored(fakeDb(rowsS), { sourceFor: async () => new MemorySource(files), select: sel });
        ok(calls === 1 && rowsS[0].document.renderVersion === RENDER_VERSION, '⑲ 2026-12-10: 原稿が同じなら選び直さない (組版の版が変わっても LLM を呼ばない)');
      }
      ok((await referencesFromSource(new MemorySource(files), '../x')) === null, '⑲ 世代の形でなければ読まない');
      // 2026-12-09 実障害: 改訂版 (revised:) の受領を読めず作り直せない行が先頭に残り、後ろの行が永久に作り直されなかった
      ok(storedSourceKind('revised:diet-wording-2026-12-08a:output/user/u/date/2026_12_05/') === 's3' && storedSourceKind('revised:a:revised:b:reproduce:c:output/user/u/') === 's3'
        && storedSourceKind('revised:a:synthetic:x:m') === 'synthetic' && storedSourceKind('manual:x') === null, '⑲ 改訂版は元の source_key で受領の読み先を決める');
      const mk = (id: string, t: string) => ({ id, diagnostic_user_id: SYN_UID, source_key: `revised:v:output/user/${id}/`, status: 'ready', selected_generation: '2026_11_29', document: { ...structuredClone(old), renderVersion: 'old', elithText: [], legacyLlmLayout: true }, generation: {}, updated_at: t, html: 'x' });
      const rows2 = [mk('bad1', 't9'), mk('bad2', 't8'), mk('bad3', 't7'), mk('ok1', 't6'), mk('ok2', 't5')];
      const rr2 = await rerenderStored(fakeDb(rows2), { sourceFor: async (r: any) => (r.id.startsWith('bad') ? null : new MemorySource(files)) });
      ok(rr2.filter((x) => x.status === 'source_unreadable').length === 3 && rr2.filter((x) => x.status === 'rerendered').map((x) => x.id).join() === 'ok1,ok2',
        `⑲ 受領を読めない行が先頭に並んでも、後ろの行の作り直しを止めない (${rr2.map((x) => x.id + ':' + x.status).join(',')})`);
      // 2026-12-09 実障害 2 回目: 作り直せない行が 12 行以上先に並んでも、後ろの行へ届く (試行の上限を件数で切らない)
      const rows3 = [...Array.from({ length: 14 }, (_, i) => mk(`bad${i}`, `t9${String(i).padStart(2, '0')}`)), mk('ok9', 't1')];
      const rr3 = await rerenderStored(fakeDb(rows3), { sourceFor: async (r: any) => (r.id.startsWith('bad') ? null : new MemorySource(files)) });
      ok(rr3.some((x) => x.id === 'ok9' && x.status === 'rerendered'), `⑲ 作り直せない行が 14 行先に並んでも、後ろの行を作り直す (${rr3.filter((x) => x.status === 'rerendered').length})`);
      // 2026-12-09 実障害 3 回目: 先頭の 1 行で起動ごと止まり (失敗の記録も残せない)、後ろの行へ永久に届かなかった
      const recent = new Date().toISOString();
      const stuck = { ...mk('stuck1', 't9'), generation: { rerenderTry: { render_version: RENDER_VERSION, at: recent } } };
      const rows4 = [stuck, mk('ok4', 't1')];
      let markedFirst = false;
      const rr4 = await rerenderStored(fakeDb(rows4), { limit: 1, sourceFor: async (r: any) => { if (r.id === 'ok4') markedFirst = rows4[1].generation?.rerenderTry?.render_version === RENDER_VERSION; return new MemorySource(files); } });
      ok(rr4.map((x) => x.id + ':' + x.status).join() === 'ok4:rerendered', `⑲ 途中で止まった行は時間を置くまで飛ばし、後ろの行を先に作り直す (${rr4.map((x) => x.id + ':' + x.status).join()})`);
      ok(markedFirst, '⑲ 重い処理の前に「試し始め」の印を残す (起動ごと止まっても次の起動が飛ばせる)');
      ok(!rows4[1].generation?.rerenderTry, '⑲ 作り直せた行には印を残さない');
      const rows5 = [{ ...mk('stale1', 't9'), generation: { rerenderTry: { render_version: RENDER_VERSION, at: '2000-01-01T00:00:00Z' } } }];
      ok((await rerenderStored(fakeDb(rows5), { sourceFor: async () => new MemorySource(files) }))[0]?.status === 'rerendered', '⑲ 時間が経てば止まった行もまた試す');
      const rows6 = [{ ...mk('oldv1', 't9'), generation: { rerenderTry: { render_version: 'render-old', at: recent } } }];
      ok((await rerenderStored(fakeDb(rows6), { sourceFor: async () => new MemorySource(files) }))[0]?.status === 'rerendered', '⑲ 前の版の印は飛ばす理由にしない');
      const wsrc = readFileSync('src/pages/api/cron/report-v2-worker.ts', 'utf8');
      // 2026-12-09 停止 (発注者承認): worker は保存済み報告書を自動で作り直さない・作り直しは公開状態を変えない
      // 2026-12-09 再開 (発注者指示「既存の報告書も新しい紙面で作り直して」): 作り直しは改訂・見本再現より先に毎回
      ok(/rerenderStored\(/.test(wsrc) && wsrc.indexOf('rerenderStored(db') < wsrc.indexOf('preflightGate(db'), '⑲ 再開: worker は保存済み報告書を組版だけ作り直す (LLM の事前確認より先)');
      ok(rows2.filter((r: any) => r.id.startsWith('ok')).every((r: any) => r.status === 'ready'), '⑲ 停止: 作り直しで公開状態 (status) を変えない');
      ok(!/(status\s*[:=]|\?)\s*[^\n;]*'needs_review'/.test(readFileSync('src/lib/report-v2/rerender.ts', 'utf8').replace(/\/\/.*$/gm, '').replace(/\.in\('status'[^)]*\)/g, '')), '⑲ 停止: rerender は needs_review を書かない');
      const psrc = readFileSync('src/lib/report-v2/pipeline.ts', 'utf8');
      const gi = psrc.indexOf('elith_fulltext_incomplete');
      ok(gi > 0 && !/trace\.status\s*=\s*'needs_review'/.test(psrc.slice(gi - 400, gi + 300)), '⑲ 停止: 全文照合 FAIL を理由に needs_review へ落とさない (記録だけ)');
    }
    {
      // ⑳ 実データの見本再現 (reproduce-run / reproduce-compare): 指摘は列挙だけ・分類つき・集計口は本文を出さない
      const { compareReproduce } = await import('../../src/lib/report-v2/reproduce-compare');
      const src = new MemorySource(buildSyntheticFiles());
      const r = await runReportV2(src, { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: {}, displayName: 'x', synthetic: true, legacyLlmLayout: true, llm: stubTransport('ok') });
      const refText = JSON.parse(new TextDecoder().decode(await src.read('output', 'date/2026_11_29/report_text.json'))).references?.text ?? null;
      const doc = structuredClone(r.document!) as any;
      const base = compareReproduce(r.bundle, doc, r.html!, refText);
      ok(base.references.source === 11 && base.references.missingInDocument.length === 0 && base.references.missingOnPage.length === 0, '⑳ 参考資料: 受領原文 11 件が文書と紙面にそろう');
      doc.manuscript.summary.lead.text = doc.manuscript.summary.lead.text + '数値は987.6です。上上回っています。前回より増加しています。';
      const c2 = compareReproduce(r.bundle, doc, r.html!, refText);
      ok(c2.findings.some((f) => f.code === 'number_not_in_source' && f.detail === '987.6' && f.category === 'llm_added'), '⑳ 原文・事実に無い数値を llm_added として拾う');
      ok(c2.findings.some((f) => f.code === 'possible_typo' && f.detail === '上上' && f.category === 'llm_added'), '⑳ 原文に無い重ね字を llm_added として拾う');
      ok(c2.findings.some((f) => f.code === 'missing_on_page' && f.category === 'layout'), '⑳ 原稿にあって紙面に無い文を layout として拾う');
      ok(JSON.stringify(doc.manuscript.summary.lead.text).includes('987.6'), '⑳ 突き合わせは原稿を書き換えない');
      const ep = readFileSync(join(process.cwd(), 'src/pages/api/report-v2/synthetic-latest.ts'), 'utf8');
      const fn = ep.slice(ep.indexOf('async function reproduceSummary'));
      ok(!/findings|excerpt|\.html\b|manifest:\s*meta|relativeKey|diagnostic_user_id/.test(fn), '⑳ 公開の集計口は抜粋・本文・uid・キーを返さない');
      const rowsFn = ep.slice(ep.indexOf('async function fullTextRows'), ep.indexOf('async function reproduceSummary'));
      const ret = rowsFn.slice(rowsFn.indexOf('const rows = '));
      ok(rowsFn.length > 0 && /u: h\(r\.diagnostic_user_id\)/.test(ret) && !/(?:^|[{,\s])(diagnostic_user_id|source_key|html|elithText|display_name)\s*:/m.test(ret.replace(/u: h\(r\.diagnostic_user_id\)/, '')),
        '⑳ 作り直しの切り分け口は uid をハッシュでだけ返し、source_key・HTML・原稿を返さない');
      const run = readFileSync(join(process.cwd(), 'src/lib/report-v2/reproduce-run.ts'), 'utf8');
      ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(run), '⑳ 対象 uid をコードに置かない (SHA-256 だけ)');
      ok(/mode: 'reproduce'/.test(run) && /allowRealPatientData: true/.test(run) && !/put\w*Object|DeleteObject|CopyObject/.test(run), '⑳ reproduce は固定世代・実データ許可は worker 内だけ・S3 は読み取りのみ');
      ok(/source_key', 'reproduce:%'/.test(readFileSync(join(process.cwd(), 'src/lib/report-v2/image-probe.ts'), 'utf8')), '⑳ 写真の欠けは reproduce の行も埋める');
      const pf = readFileSync(join(process.cwd(), 'src/lib/report-v2/gemini-preflight.ts'), 'utf8');
      const wk = readFileSync(join(process.cwd(), 'src/pages/api/cron/report-v2-worker.ts'), 'utf8');
      ok(/gate\.ok\s*\n?\s*\?\s*await runReproduceOnce/.test(wk), '⑳ 実データ生成は Gemini の事前確認が 200 のときだけ走る');
      ok(!/S3Source|buildInventory|diagnosis_results|display_name/.test(pf) && /sha256_16/.test(pf) && !/key:\s*key\b/.test(pf), '⑳ 事前確認は患者データを使わず、キー本体を記録しない (指紋だけ)');
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  if (fails.length) {
    console.error(`❌ verify:report-v2 — ${fails.length} 件 FAIL / ${pass} PASS`);
    for (const f of fails) console.error('  ✗ ' + f);
    process.exit(1);
  }
  console.log(`✅ verify:report-v2 — ${pass} 件すべて PASS`);
}
main().catch((e) => { console.error(e); process.exit(1); });
