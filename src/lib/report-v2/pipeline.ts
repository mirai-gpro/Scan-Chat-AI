/**
 * V2 の通し処理: 取得元 → 全件台帳 → 選定 → Evidence Bundle → 文書 → HTML。
 * **顧客向け原稿は Elith 受領 JSON だけ** (2026-12-09 最終仕様)。LLM 原稿 (生成・検証・再編集・監査) は旧版処理 (legacyLlmLayout) だけ。
 *
 * **固定文へのフォールバックは無い** (発注者指示 2026-12-05)。
 *   - `generation_failed` … 原稿なし。文書も HTML も作らない
 *   - `needs_review`      … 原稿と未解決の問題を残し、管理者プレビュー用の帯つき HTML を作る (公開不可)
 *   - `complete_pending_approval` … 管理者・医学的確認待ち (draft のまま。公開は承認後)
 * V1 には一切影響しない。
 */
import { fullTextGate } from './elith-fulltext';
import { planElithLayout } from './elith-layout';
import { selectElith } from './elith-select';
import { inputCoverage, PROMPT_VERSION } from './llm';
import { emptyManuscript } from './manuscript';
import { buildInventory } from './inventory';
import { selectData, type SelectOptions } from './selection';
import { buildEvidenceBundle } from './evidence';
import { assembleDocument } from './compose';
import { generateManuscript } from './generate';
import { renderReportV2, RENDER_VERSION, type RenderAssets } from './render';
import type { LlmTransport } from './llm';
import { generateVisuals, type ImageClient } from './visuals';
import type { ReportSource } from './source';
import type { EvidenceBundle, GenerationTrace, ReportV2Document } from './types';

export interface RunOptions extends SelectOptions {
  displayName: string;
  synthetic: boolean;
  /** 文章を書く LLM。null なら `generation_failed` (固定文では組まない)。 */
  llm: LlmTransport | null;
  allowRealPatientData?: boolean;
  assets?: RenderAssets;
  /** 写真・グラフを LLM で設計・生成する (`visuals.ts`)。指定が無ければ行わない。 */
  visuals?: { imageClient: ImageClient | null; concurrency?: number };
  now?: () => Date;
  /**
   * 旧版処理 (Elith 受領原稿を使わず LLM 原稿だけで組む)。**明示したときだけ**。
   * 既定 (正式な V2) では受領原稿が取れない・対応表で配置できないとき生成を止める (LLM 原稿へは落とさない)。
   */
  legacyLlmLayout?: boolean;
}

export interface RunResult {
  bundle: EvidenceBundle;
  generation: GenerationTrace;
  document: ReportV2Document | null;
  html: string | null;
  timings: Record<string, number>;
}

export async function runReportV2(source: ReportSource, opt: RunOptions): Promise<RunResult> {
  const t: Record<string, number> = {};
  let s = Date.now();
  const inv = await buildInventory(source); t.inventory_ms = Date.now() - s;
  s = Date.now();
  const sel = selectData(inv, opt);
  const bundle = buildEvidenceBundle(inv, sel, { uid: opt.uid, mode: opt.mode, synthetic: opt.synthetic }); t.evidence_ms = Date.now() - s;

  // 正式な V2 は Elith 受領原稿が前提 (2026-12-09 追加修正指示 E)。取れない・配置できないなら LLM を呼ぶ前に止める。
  if (!opt.legacyLlmLayout) {
    let err: string | null = bundle.elithSource?.sections.length ? null : 'elith_source_missing';
    if (!err) { try { planElithLayout(bundle.elithSource!.sections); } catch (e) { err = String(e instanceof Error ? e.message : e).slice(0, 200); } }
    if (err) {
      return { bundle, document: null, html: null, timings: t, generation: { status: 'generation_failed', model: null, promptVersion: PROMPT_VERSION, rounds: [], unresolved: [],
        inputCoverage: { facts: bundle.facts.length, elithSections: [], references: bundle.references.length }, error: err } };
    }
  }
  s = Date.now();
  // 【2026-12-09 最終仕様・発注者指示】顧客向け原稿の正本は Elith 受領 JSON だけ。正式な V2 (Elith 配置) では
  // LLM に顧客向け文章を書かせない (呼び出しもしない = 費用も出ない)。LLM 原稿は旧版処理 (legacyLlmLayout) だけ。
  const gen = opt.legacyLlmLayout
    ? await generateManuscript(bundle, opt.llm, { allowRealPatientData: opt.allowRealPatientData, now: opt.now })
    : { manuscript: emptyManuscript({ model: '', promptVersion: PROMPT_VERSION, generatedAt: (opt.now ?? (() => new Date()))().toISOString(), round: 0 }),
        trace: { status: 'complete_pending_approval', model: null, promptVersion: PROMPT_VERSION, rounds: [], unresolved: [], inputCoverage: inputCoverage(bundle) } as GenerationTrace };
  const { manuscript, trace } = gen;
  t.llm_ms = Date.now() - s;
  if (!manuscript || trace.status === 'generation_failed') {
    return { bundle, generation: trace, document: null, html: null, timings: t };
  }
  const document = assembleDocument(bundle, manuscript, trace, { displayName: opt.displayName });
  if (opt.legacyLlmLayout) document.legacyLlmLayout = true;
  // 【2026-12-10 発注者承認】欄・強調・表紙のテーマ・次の行動は、LLM が Elith 原文の文番号を選ぶだけ (文は書かない)。
  // 失敗しても紙面は作る (選ばれなかった欄は出さない)。実患者の原稿の送信は承認済み (allowRealPatientData)。
  if (!opt.legacyLlmLayout && bundle.elithSource?.sections.length && opt.llm && (bundle.synthetic || opt.allowRealPatientData)) {
    s = Date.now();
    try {
      document.elithSelection = await selectElith(planElithLayout(bundle.elithSource.sections), bundle.elithSource.sections, opt.llm, opt.now);
    } catch (e) {
      trace.unresolved.push({ path: 'elithSelection', code: 'elith_selection_failed', source: 'program', message: String(e instanceof Error ? e.message : e).slice(0, 200) });
    }
    t.select_ms = Date.now() - s;
  }
  // 写真・グラフの設計は LLM を使う (顧客向け文章ではない)。実患者データは承認が無ければ送らない。
  if (opt.visuals && opt.llm && (bundle.synthetic || opt.allowRealPatientData)) {
    s = Date.now();
    document.visuals = await generateVisuals(document, opt.llm, opt.visuals);
    t.visuals_ms = Date.now() - s;
    // 写真は必須 (発注者指示 2026-12-06)。実画像が入らなかった枠があれば完成扱いにしない。
    const missing = document.visuals.trace.missingPhotos ?? [];
    if (missing.length) {
      trace.unresolved.push({ path: 'visuals.images', code: 'photos_missing', source: 'program',
        message: `${missing.length} photo slot(s) have no generated image: ${missing.join(', ')}` });
      if (trace.status === 'complete_pending_approval') trace.status = 'needs_review';
    }
  }
  s = Date.now();
  document.renderVersion = RENDER_VERSION;
  const html = renderReportV2(document, opt.assets); t.render_ms = Date.now() - s;
  // Elith 受領原稿が 1 行でも欠け・変わっていれば完成扱いにしない (2026-12-09 P0)
  if (bundle.elithSource) {
    const g = fullTextGate(document, html);
    (trace as unknown as { elithFullText?: unknown }).elithFullText = g.summary;
    if (!g.check.ok) {
      // 【2026-12-09 停止・発注者承認】記録だけ残し、これを理由に非公開 (needs_review) へ落とさない。
      trace.unresolved.push({ path: 'elithText', code: 'elith_fulltext_incomplete', source: 'program', message: JSON.stringify(g.summary) });
    }
  }
  return { bundle, generation: trace, document, html, timings: t };
}
