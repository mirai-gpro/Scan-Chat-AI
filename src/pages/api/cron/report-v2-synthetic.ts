/**
 * Vercel Cron: AI疾病予防報告書 V2 を **合成データだけで** 本番の Gemini キーで生成する検証ジョブ。
 *
 * - 認証は Vercel Cron が付ける `Authorization: Bearer CRON_SECRET` (鍵を外から入力しない)。
 * - 入力は `synthetic-fixture.ts` の合成データだけ。S3 は読まない。実患者データは渡らない。
 * - デプロイ (コミット) ごと・モデルごとに 1 回だけ実行し、結果を `report_v2_versions` に
 *   `source_key = synthetic:<commit>:<model>` で保存する (実利用者の行とは source_key で分かれる)。
 * - 読み出しは `/api/report-v2/synthetic-latest` (合成行だけ)。
 */
import type { APIRoute } from 'astro';
import { getServerSupabase } from '../../../lib/supabase';
import { runReportV2 } from '../../../lib/report-v2/pipeline';
import { geminiTransport, inputCoverage, type LlmCallRecord } from '../../../lib/report-v2/llm';
import { buildSyntheticFiles, MemorySource, SYN_UID } from '../../../lib/report-v2/synthetic-fixture';

export const prerender = false;
export const config = { maxDuration: 800 };

const PINS = {
  HealthCheckupData: '2025_12_25', HealthAgeData: '2025_12_25', Other: '2026_09_02',
  GeneticTestResultData: '2026_10_05', LifestyleQuestionnaireData: '2026_10_05',
} as const;
const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

function authorized(request: Request): boolean {
  const cron = import.meta.env.CRON_SECRET || process.env.CRON_SECRET;
  const provided = /^Bearer\s+(.+)$/i.exec((request.headers.get('authorization') || '').trim())?.[1];
  return !!cron && provided === cron;
}

export const GET: APIRoute = async ({ request }) => {
  if (!authorized(request)) return json({ ok: false, error: 'unauthorized' }, 401);
  const apiKey = import.meta.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) return json({ ok: false, error: 'gemini_not_configured' }, 503);
  const sb = getServerSupabase();
  if (!sb) return json({ ok: false, error: 'database_not_configured' }, 503);
  const db = sb.schema('diagnosis') as any;

  const model = import.meta.env.REPORT_V2_MODEL || process.env.REPORT_V2_MODEL || 'gemini-3.1-flash-lite';
  const commit = (process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 12);
  const sourceKey = `synthetic:${commit}:${model}`;

  const { data: existing, error: seenErr } = await db.from('report_v2_versions')
    .select('status,attempt_count,started_at').eq('source_key', sourceKey).maybeSingle();
  if (seenErr) return json({ ok: false, error: 'v2_store_unavailable' }, 500);
  if (existing && ['ready', 'needs_review'].includes(existing.status)) return json({ ok: true, status: 'already_done', sourceKey });
  if (existing?.status === 'processing' && Date.now() - Date.parse(existing.started_at || '1970-01-01') < 20 * 60 * 1000) {
    return json({ ok: true, status: 'in_progress', sourceKey });
  }
  const n = (existing?.attempt_count || 0) + 1;
  if (n > 3) return json({ ok: true, status: 'gave_up', sourceKey });
  const start = new Date().toISOString();
  const claim = existing
    ? await db.from('report_v2_versions').update({ status: 'processing', attempt_count: n, started_at: start, error: null })
        .eq('source_key', sourceKey).eq('attempt_count', existing.attempt_count).select('id').maybeSingle()
    : await db.from('report_v2_versions').insert({ diagnostic_user_id: SYN_UID, source_key: sourceKey,
        selected_generation: '2026_11_29', status: 'processing', attempt_count: 1, started_at: start })
        .select('id').maybeSingle();
  if (claim.error || !claim.data) return json({ ok: true, status: 'lost_claim', sourceKey });

  const calls: LlmCallRecord[] = [];
  const t0 = Date.now();
  try {
    const llm = await geminiTransport(apiKey, model, (c) => calls.push(c));
    const r = await runReportV2(new MemorySource(buildSyntheticFiles()), {
      uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS,
      displayName: '（合成データ）', synthetic: true, llm,
      assets: { wellfortLogo: '/wellfort_logo.png', welltectLogo: '/welltect_logo.png' },
    });
    const status = r.generation.status === 'complete_pending_approval' ? 'ready'
      : r.generation.status === 'needs_review' ? 'needs_review' : 'failed';
    const now = new Date().toISOString();
    await db.from('report_v2_versions').update({
      status, html: r.html, document: r.document,
      generation: { ...r.generation, model, input_coverage: inputCoverage(r.bundle) },
      calls, timings: { ...r.timings, total_ms: Date.now() - t0 },
      completed_at: now, updated_at: now, error: status === 'failed' ? 'generation_failed' : null,
    }).eq('id', claim.data.id);
    return json({ ok: status !== 'failed', status, sourceKey, calls: calls.length });
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 200) : 'exception';
    await db.from('report_v2_versions').update({ status: 'failed', error: msg, calls, updated_at: new Date().toISOString() })
      .eq('id', claim.data.id);
    return json({ ok: false, status: 'failed', error: msg }, 500);
  }
};
