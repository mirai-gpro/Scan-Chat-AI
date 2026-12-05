/**
 * V2 の通し処理: 取得元 → 全件台帳 → 選定 → Evidence Bundle → 文章案 → 検証 → 文書 → HTML。
 *
 * 文章案は差し替え可能 (`text`):
 *   - 'template' … 固定文 (外部送信なし。実患者データの既定)
 *   - LlmTransport … LLM (合成データのみ。`llm.ts` が実データを拒否する)
 * LLM が失敗したら固定文へ落とし、その事実を監査に残す (V1 には一切影響しない)。
 */
import { buildInventory } from './inventory';
import { selectData, type SelectOptions } from './selection';
import { buildEvidenceBundle } from './evidence';
import { assembleDocument, templateTextPlan } from './compose';
import { llmTextPlan, type LlmTransport } from './llm';
import { validatePlan } from './validate';
import { renderReportV2, type RenderAssets } from './render';
import type { ReportSource } from './source';
import type { ReportV2Document, EvidenceBundle } from './types';

export interface RunOptions extends SelectOptions {
  displayName: string;
  synthetic: boolean;
  text: 'template' | LlmTransport;
  allowRealPatientData?: boolean;
  assets?: RenderAssets;
}

export interface RunResult {
  bundle: EvidenceBundle;
  document: ReportV2Document;
  html: string;
  timings: Record<string, number>;
  llmError: string | null;
}

export async function runReportV2(source: ReportSource, opt: RunOptions): Promise<RunResult> {
  const t: Record<string, number> = {};
  const lap = (k: string, s: number) => { t[k] = Date.now() - s; };
  let s = Date.now();
  const inv = await buildInventory(source); lap('inventory_ms', s);
  s = Date.now();
  const sel = selectData(inv, opt);
  const bundle = buildEvidenceBundle(inv, sel, { uid: opt.uid, mode: opt.mode, synthetic: opt.synthetic }); lap('evidence_ms', s);

  s = Date.now();
  const base = templateTextPlan(bundle);
  let plan = base;
  let llmError: string | null = null;
  if (opt.text !== 'template') {
    try {
      plan = await llmTextPlan(bundle, opt.text, { allowRealPatientData: opt.allowRealPatientData, findings: base.findings });
    } catch (e) {
      llmError = e instanceof Error ? e.message : String(e);
      bundle.flags.push({ code: 'llm_failed_fallback_template', message: `LLM 生成に失敗したため固定文で組みました: ${llmError}`, scope: 'text' });
      plan = base;
    }
  }
  lap('text_ms', s);
  const { plan: checked, dropped } = validatePlan(plan, bundle);
  const document = assembleDocument(bundle, checked, { displayName: opt.displayName, dropped });
  s = Date.now();
  const html = renderReportV2(document, opt.assets); lap('render_ms', s);
  return { bundle, document, html, timings: t, llmError };
}
