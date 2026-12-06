/**
 * 合成データで生成した V2 報告書の最新結果を返す (検証用・合成行だけ)。
 * `source_key` が `synthetic:` で始まる行しか読まないので、実利用者の報告書は返らない。
 * 中身は合成 fixture と、それを材料に Gemini が書いた文章だけ (個人情報・鍵を含まない)。
 *   GET /api/report-v2/synthetic-latest            … 状態・原稿・検証/監査履歴・呼び出し記録 (JSON)
 *   GET /api/report-v2/synthetic-latest?format=html … 紙面 HTML
 *   GET /api/report-v2/synthetic-latest?model=<id>  … そのモデルの最新 (モデル比較用・format=html と併用可)
 *   GET /api/report-v2/synthetic-latest?probe=1 … 画像 1 枚の probe の履歴 (`&format=html` で成功した 1 枚を表示)
 *   GET /api/report-v2/synthetic-latest?live=1&days=7 … **実受領の生成の集計だけ** (件数・状態・写真/グラフの成否・時間・推定費用)。
 *     実利用者の uid・氏名・本文・数値・日時は返さない (サーバ内で数えるだけ)。
 */
import type { APIRoute } from 'astro';
import { getServerSupabase } from '../../../lib/supabase';
import { SYN_UID } from '../../../lib/report-v2/synthetic-fixture';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const sb = getServerSupabase();
  if (!sb) return new Response('unavailable', { status: 503 });
  if (url.searchParams.get('probe') === '1') {
    // 画像 1 枚の probe の履歴 (成功のモデル・API・時間・費用 / 429 の quotaId・Tier・プロジェクト番号)。鍵は含まない。
    const { data, error } = await (sb.schema('diagnosis') as any).from('report_v2_versions')
      .select('source_key,status,generation,started_at,completed_at').eq('diagnostic_user_id', SYN_UID)
      .like('source_key', 'image-probe:%').order('started_at', { ascending: false }).limit(10);
    if (error) return new Response('lookup_failed', { status: 503 });
    if (url.searchParams.get('format') === 'html') {
      const { data: ok } = await (sb.schema('diagnosis') as any).from('report_v2_versions').select('html').eq('diagnostic_user_id', SYN_UID)
        .like('source_key', 'image-probe:%').eq('status', 'ready').order('started_at', { ascending: false }).limit(1).maybeSingle();
      if (!ok?.html) return new Response('no_successful_probe', { status: 404 });
      return new Response(String(ok.html), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
    }
    return new Response(JSON.stringify(data ?? []), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  }
  if (url.searchParams.get('live') === '1') return liveSummary(sb, Number(url.searchParams.get('days') || 7));
  // ?model=gemini-3.5-flash でモデルごとの最新 (比較用)。英数字と . - だけ受ける
  const mq = url.searchParams.get('model') ?? '';
  const model = /^[a-z0-9.\-]{3,60}$/.test(mq) ? mq : '';
  const { data, error } = await (sb.schema('diagnosis') as any).from('report_v2_versions')
    .select('source_key,status,html,document,generation,calls,timings,error,attempt_count,started_at,completed_at')
    .eq('diagnostic_user_id', SYN_UID).like('source_key', model ? `synthetic:%:${model}` : 'synthetic:%')
    .order('started_at', { ascending: false }).limit(1).maybeSingle();
  if (error) return new Response('lookup_failed', { status: 503 });
  if (!data) return new Response('not_found', { status: 404 });
  if (url.searchParams.get('format') === 'html') {
    if (!data.html) return new Response('no_html', { status: 404 });
    return new Response(String(data.html), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  }
  const { html, ...rest } = data;
  return new Response(JSON.stringify({ ...rest, has_html: !!html }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
};

type Trace = { images?: { ok?: boolean; ms?: number; usdEstimate?: number | null; model?: string; api?: string }[]; imagesMs?: number; planMs?: number; reviseMs?: number | null; imageUsd?: number; planOk?: boolean } | null;
async function liveSummary(sb: any, daysRaw: number) {
  const days = Math.min(30, Math.max(1, Number.isFinite(daysRaw) ? Math.floor(daysRaw) : 7));
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data, error } = await sb.schema('diagnosis').from('report_v2_versions')
    .select('status,timings,trace:document->visuals->trace,charts:document->visuals->charts')
    .neq('diagnostic_user_id', SYN_UID).like('source_key', 'output/user/%').gte('started_at', since).limit(500);
  if (error) return new Response('lookup_failed', { status: 503 });
  const rows = (data ?? []) as { status: string; timings: Record<string, number> | null; trace: Trace; charts: { origin?: string }[] | null }[];
  const byStatus: Record<string, number> = {};
  const models: Record<string, number> = {};
  let withVisuals = 0, imgOk = 0, imgFail = 0, usd = 0, chartsLlm = 0, chartsProgram = 0;
  const totals: number[] = []; const visMs: number[] = []; const imgMs: number[] = [];
  for (const r of rows) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    if (r.timings?.total_ms) totals.push(r.timings.total_ms);
    if (r.timings?.visuals_ms) visMs.push(r.timings.visuals_ms);
    if (r.trace) {
      withVisuals++;
      for (const i of r.trace.images ?? []) { if (i.ok) { imgOk++; if (i.ms) imgMs.push(i.ms); if (i.model) models[`${i.model}/${i.api}`] = (models[`${i.model}/${i.api}`] ?? 0) + 1; } else imgFail++; }
      usd += r.trace.imageUsd ?? 0;
    }
    for (const c of r.charts ?? []) c.origin === 'llm' ? chartsLlm++ : chartsProgram++;
  }
  const stat = (xs: number[]) => (xs.length ? { n: xs.length, avg_ms: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length), max_ms: Math.max(...xs) } : null);
  return new Response(JSON.stringify({ days, runs: rows.length, by_status: byStatus, with_visuals: withVisuals,
    images: { ok: imgOk, failed: imgFail, per_image: stat(imgMs), models, usd_estimate: Math.round(usd * 10000) / 10000 },
    charts: { llm_designed: chartsLlm, program_fallback: chartsProgram },
    time: { total: stat(totals), visuals: stat(visMs) } }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}
