/**
 * admin: AI疾病予防報告書 V2 を **合成データだけで** 実 Gemini に書かせる検証口。
 *
 *   POST /api/admin/report-v2/synthetic-run   (Bearer ADMIN_API_KEY)
 *     body: { model?: 'gemini-3.1-flash-lite' | 'gemini-3.5-flash' }
 *
 * 目的 = 文章品質の評価 (発注者指示 2026-12-05)。Gemini キーは Vercel のサーバ側にしか無いので、
 * 生成はここで行い、結果 (原稿・検証/監査/再編集の履歴・HTML・時間・トークン数) を返す。
 *
 * 【隔離】
 *   - 入力は `synthetic-fixture.ts` の**合成データだけ**。uid・S3 キー・本文を**受け取らない**。
 *   - 取得元はメモリ (`MemorySource`)。**S3 にも DB にも触れない** (import もしない)。
 *   - `synthetic: true` 固定・`allowRealPatientData` は渡さない (= 実患者データは generate.ts が拒否)。
 *   - 結果は応答で返すだけで**保存も公開もしない**。V1・承認・ダッシュボードとは繋がっていない。
 *   - 認証なしでは動かない (Bearer ADMIN_API_KEY)。モデルは allow-list。
 */
import type { APIRoute } from 'astro';
import { isAdminAuthorized } from '../../../../lib/api-auth';
import { runReportV2 } from '../../../../lib/report-v2/pipeline';
import { geminiTransport, inputCoverage, type LlmCallRecord } from '../../../../lib/report-v2/llm';
import { buildSyntheticFiles, MemorySource, SYN_UID } from '../../../../lib/report-v2/synthetic-fixture';

export const prerender = false;
/** 生成 → 検証 → 再編集 (最大 2 回) → 監査 で最大 4〜5 回の生成を直列に呼ぶ。 */
export const config = { maxDuration: 800 };

const MODELS = new Set(['gemini-3.1-flash-lite', 'gemini-3.5-flash']);
const PINS = {
  HealthCheckupData: '2025_12_25', HealthAgeData: '2025_12_25', Other: '2026_09_02',
  GeneticTestResultData: '2026_10_05', LifestyleQuestionnaireData: '2026_10_05',
} as const;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export const POST: APIRoute = async ({ request }) => {
  if (!isAdminAuthorized(request)) return json({ error: 'unauthorized' }, 401);
  const apiKey = import.meta.env.GEMINI_API_KEY;
  if (!apiKey) return json({ error: 'GEMINI_API_KEY is not configured' }, 500);

  let body: { model?: unknown } = {};
  try { body = (await request.json()) as typeof body; } catch { /* 空の body は既定 */ }
  const model = typeof body.model === 'string' ? body.model : 'gemini-3.1-flash-lite';
  if (!MODELS.has(model)) return json({ error: 'model_not_allowed', allowed: [...MODELS] }, 400);

  const calls: LlmCallRecord[] = [];
  const llm = await geminiTransport(apiKey, model, (r) => calls.push(r));
  const t0 = Date.now();
  const r = await runReportV2(new MemorySource(buildSyntheticFiles()), {
    uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS,
    displayName: '（合成データ）', synthetic: true, llm,
  });
  const sum = (k: keyof LlmCallRecord) => calls.reduce((a, c) => a + (typeof c[k] === 'number' ? (c[k] as number) : 0), 0);

  return json({
    synthetic: true,
    model,
    status: r.generation.status,
    elapsed_ms: Date.now() - t0,
    timings: r.timings,
    calls,
    tokens: {
      prompt: sum('promptTokens'), output: sum('outputTokens'), thoughts: sum('thoughtsTokens'), total: sum('totalTokens'),
    },
    input_coverage: inputCoverage(r.bundle),
    generation: r.generation,
    document: r.document,
    html: r.html,
  });
};
