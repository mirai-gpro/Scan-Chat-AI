/**
 * Server-only V2 worker. Elith intake continues to populate diagnosis_results.
 * This job reads complete received generations from S3, generates the V2 report,
 * and persists versioned HTML for the viewer. Does not replace/delete V1.
 * Requires CRON_SECRET (Vercel) or ADMIN_API_KEY.
 */
import type { APIRoute } from 'astro';
import { getServerSupabase } from '../../../lib/supabase';
import { runLiveReportV2 } from '../../../lib/report-v2/live-run';
import { S3Source } from '../../../lib/report-v2/s3-source';
import { fillMissingPhotos, reportImageClient, runImageProbe } from '../../../lib/report-v2/image-probe';
import { runSyntheticOnce } from '../../../lib/report-v2/synthetic-run';
import { rerenderStored, storedSourceKind } from '../../../lib/report-v2/rerender';
import { runReproduceOnce } from '../../../lib/report-v2/reproduce-run';
import { preflightGate } from '../../../lib/report-v2/gemini-preflight';
import { fillVisualsOnce, reviseStoredOnce } from '../../../lib/report-v2/chapter-revise';
import { geminiTransport } from '../../../lib/report-v2/llm';
import { selectElith } from '../../../lib/report-v2/elith-select';
import { planElithLayout } from '../../../lib/report-v2/elith-layout';
import { REPORT_V2_DEFAULT_MODEL } from '../../../lib/report-v2/llm';
import { buildSyntheticFiles, MemorySource } from '../../../lib/report-v2/synthetic-fixture';
import { startBeat } from '../../../lib/report-v2/worker-beat';

export const prerender = false;
export const config = { maxDuration: 800 };

type Row = { diagnostic_user_id: string; source_key: string; received_at: string };
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type':'application/json', 'cache-control':'no-store' } });

function authorized(request: Request): boolean {
  const cron = import.meta.env.CRON_SECRET || process.env.CRON_SECRET;
  const admin = import.meta.env.ADMIN_API_KEY || process.env.ADMIN_API_KEY;
  const provided = /^Bearer\s+(.+)$/i.exec((request.headers.get('authorization') || '').trim())?.[1];
  return !!provided && (!!cron && provided === cron || !!admin && provided === admin);
}
function sourceGeneration(uid: string, key: string): string | null {
  const m = new RegExp('^output/user/' + uid.replace(/[-]/g, '\\-') + '/date/(\\d{4}_\\d{2}_\\d{2})/?$', 'i').exec(key);
  return m?.[1] ?? null;
}
export const GET: APIRoute = async ({request}) => {
  if (!authorized(request)) return json({ok:false,error:'unauthorized'},401);
  // Cron/ADMIN Bearer authorization is the production execution gate.
  // No second environment flag: absent/miscompiled flags can silently block
  // the time-critical Elith receipt path while strong authentication is intact.
  const sb = getServerSupabase();
  if (!sb) return json({ok:false,error:'database_not_configured'},503);
  const db = sb.schema('diagnosis') as any;
  // 起動ごとの進み具合 (段階・行の種類・時間・エラーコードだけ)。?worker=1 で読める (2026-12-10)
  const beat = await startBeat(db);
  // One candidate per invocation; on every subsequent cron tick, continue with remaining rows.
  const {data: rows, error: scanErr} = await db.from('diagnosis_results')
    .select('diagnostic_user_id,source_key,received_at').eq('status','received')
    .like('source_key','output/user/%').order('received_at',{ascending:false}).limit(100);
  if (scanErr) return json({ok:false,error:'scan_failed'},500);
  for (const row of (rows || []) as Row[]) {
    const gen = sourceGeneration(row.diagnostic_user_id,row.source_key);
    if (!gen) continue;
    // A DB receipt row can lag behind Elith's newest S3 generation.
    // Skip stale rows BEFORE calling Gemini, without charging tokens.
    const objects = await new S3Source(row.diagnostic_user_id).list();
    const generations = new Map<string, { count:number; hasReport:boolean }>();
    for (const o of objects) {
      if (o.side !== 'output') continue;
      const m = /^date\/(\d{4}_\d{2}_\d{2})\/([^/]+)$/.exec(o.relativeKey);
      if (!m) continue;
      const entry = generations.get(m[1]) || {count:0,hasReport:false};
      entry.count++;
      if (m[2] === 'report_text.json') entry.hasReport = true;
      generations.set(m[1],entry);
    }
    const latestS3 = [...generations.entries()]
      .filter(([,entry])=> entry.hasReport && entry.count >= 2)
      .map(([date])=>date).sort().at(-1);
    if (latestS3 && latestS3 !== gen) continue;

    const {data: existing,error: seenErr} = await db.from('report_v2_versions')
      .select('status,attempt_count,started_at').eq('source_key',row.source_key).maybeSingle();
    if (seenErr) return json({ok:false,error:'v2_store_unavailable'},500);
    if (existing && ['ready','needs_review'].includes(existing.status)) continue;
    if (existing?.status === 'processing' &&
       Date.now() - Date.parse(existing.started_at || '1970-01-01') < 20*60*1000) continue;
    const n = (existing?.attempt_count || 0) + 1;
    if (n > 3) continue;
    const start = new Date().toISOString();
    // Idempotent claim; a concurrent worker that loses the race skips this run.
    let claimed: any;
    if (!existing) {
      const r = await db.from('report_v2_versions')
        .insert({diagnostic_user_id:row.diagnostic_user_id,source_key:row.source_key,
          selected_generation:gen,status:'processing',attempt_count:1,started_at:start})
        .select('id').maybeSingle();
      if (r.error || !r.data) continue;
      claimed = r.data;
    } else {
      const r = await db.from('report_v2_versions')
        .update({status:'processing',attempt_count:n,started_at:start,error:null})
        .eq('source_key',row.source_key).eq('status',existing.status)
        .eq('attempt_count',existing.attempt_count).select('id').maybeSingle();
      if (r.error || !r.data) continue;
      claimed = r.data;
    }
    try {
      // Patient's stored name is only used on the HTML. Never included in the LLM input.
      const {data: profile} = await db.from('app_users').select('display_name_cache')
        .eq('diagnostic_user_id',row.diagnostic_user_id).maybeSingle();
      const displayName = profile?.display_name_cache ? String(profile.display_name_cache) + '様' : 'お客様';
      await beat.step('receipt_generating');
      const result = await runLiveReportV2(row.diagnostic_user_id,displayName);
      if (result.selectedGeneration !== gen) throw new Error('selected_generation_changed');
      const status = result.status === 'complete_pending_approval' ? 'ready'
        : result.status === 'needs_review' ? 'needs_review' : 'failed';
      const {error: writeError} = await db.from('report_v2_versions').update({
        status, selected_generation:result.selectedGeneration, html:result.html,
        document:result.document, generation:result.generation, calls:result.calls,
        timings:result.timings, completed_at:new Date().toISOString(),
        error:status === 'failed' ? 'generation_failed' : null,
        updated_at:new Date().toISOString(),
      }).eq('id',claimed.id);
      if (writeError) throw new Error('v2_write_failed');
      return json({ok:status !== 'failed',status,generation:result.selectedGeneration,
        rounds:result.calls.length,hasHtml:!!result.html});
    } catch(e) {
      const msg = e instanceof Error ? e.message.slice(0,120) : 'v2_worker_exception';
      await db.from('report_v2_versions').update({
        status:'failed',error:msg,updated_at:new Date().toISOString(),
      }).eq('id',claimed.id);
      console.error('[report-v2] generation failed:',msg);
      return json({ok:false,status:'failed',error:msg},500);
    }
  }
  // 実受領の処理待ちが無いときだけ、合成データの検証生成をコミットごとに 1 回行う (実報告書を優先)。
  // 画像は文章と切り離す (発注者指示 2026-12-06): まず 1 枚だけの probe。通ったら写真の欠けだけを埋める。
  // 組版を変えた配備では、保存済みの報告書を組版だけ作り直す (文章・写真・グラフは再生成しない)。
  // 実データの見本再現 (発注者指示 2026-12-06): 固定した 1 受領世代を、コミットごとに 1 回だけ。
  // 先に本番キーで最小の 1 回 (患者データなし) を確かめ、200 のときだけ実データを生成する (429 で空振りしない)。
  // 【2026-12-09 再開・発注者指示「既存の報告書も新しい紙面で作り直して」】保存済み報告書を組版だけ作り直す
  // (文章・写真・グラフは再生成しない)。LLM を使わず安いので、改訂・見本再現・写真より先に毎回行う。
  // 全文照合の結果は記録だけで公開状態は変えない (#429 の停止はそのまま)。
  await beat.step('rerender');
  const rerendered = await rerenderStored(db, { limit: 3, trace: (e) => beat.add(e), sourceFor: async (r) => {
    const kind = storedSourceKind(r.source_key);
    return kind === 'synthetic' ? new MemorySource(buildSyntheticFiles()) : kind === 's3' ? new S3Source(r.diagnostic_user_id) : null;
  },
  // 欄・強調・表紙のテーマ・次の行動は LLM が Elith 原文の文番号を選ぶ (2026-12-10 発注者承認: 実患者の原稿の送信も可)。
  // 鍵が無い・Gemini が落ちた行は版を上げずに後でやり直す (rerender.ts)
  select: async (sections) => {
    const apiKey = import.meta.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');
    return selectElith(planElithLayout(sections), sections, await geminiTransport(apiKey, import.meta.env.REPORT_V2_MODEL || REPORT_V2_DEFAULT_MODEL));
  } }).catch((e) => [{ status: 'failed', error: String(e).slice(0, 120) }]);
  await beat.step('after_rerender', { rerendered: rerendered.map((r) => r.status) });
  const gate = await preflightGate(db, import.meta.env.REPORT_V2_MODEL || REPORT_V2_DEFAULT_MODEL)
    .catch((e) => ({ ok: false, result: null, cached: false, error: String(e).slice(0, 120) }));
  await beat.step('gate', { gate_ok: gate.ok });
  const reproduce = gate.ok
    ? await runReproduceOnce(db).catch((e) => ({ status: 'failed', error: String(e).slice(0, 120) }))
    : { status: 'blocked_by_gemini_preflight', preflight_status: gate.result?.status ?? null };
  if (['ready', 'needs_review', 'failed'].includes(String(reproduce.status))) return json({ ok: true, status: 'reproduce_ran', reproduce, rerendered });
  // 保存済みの報告書を「必要な章だけ」改訂する (発注者指示 2026-12-06 P1)。原稿全体・写真は作り直さない。1 起動 1 件。
  await beat.step('revise', { reproduce: String(reproduce.status) });
  const revised = gate.ok
    ? await reviseStoredOnce(db, {
        llm: async () => {
          const apiKey = import.meta.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
          if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');
          return geminiTransport(apiKey, import.meta.env.REPORT_V2_MODEL || REPORT_V2_DEFAULT_MODEL);
        },
        sourceFor: (uid) => new S3Source(uid),
      }).catch((e) => ({ status: 'failed', error: String(e).slice(0, 120) }))
    : { status: 'blocked_by_gemini_preflight' };
  if (['ready', 'needs_review', 'failed'].includes(String(revised.status))) return json({ ok: true, status: 'revise_ran', revised, rerendered });
  // 写真・グラフが無い保存済みの報告書に、写真・グラフだけを足す (文章は作り直さない)。1 起動 1 件。
  await beat.step('visuals', { revised: String(revised.status) });
  const visualsFilled = gate.ok
    ? await fillVisualsOnce(db, {
        llm: async () => {
          const apiKey = import.meta.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
          if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');
          return geminiTransport(apiKey, import.meta.env.REPORT_V2_MODEL || REPORT_V2_DEFAULT_MODEL);
        },
        imageClient: async () => (await reportImageClient())?.client ?? null,
      }).catch((e) => ({ status: 'failed', error: String(e).slice(0, 120) }))
    : { status: 'blocked_by_gemini_preflight' };
  if (['ready', 'needs_review', 'failed'].includes(String(visualsFilled.status))) return json({ ok: true, status: 'visuals_filled', visualsFilled, rerendered });
  await beat.step('image_probe', { visuals: String(visualsFilled.status) });
  const probe = await runImageProbe(db).catch((e) => ({ status: 'probe_error', error: String(e).slice(0, 120) }));
  const photos = probe.status === 'probe_ok'
    ? await fillMissingPhotos(db).catch((e) => ({ status: 'photo_fill_failed', error: String(e).slice(0, 120) }))
    : { status: 'skipped_until_probe_ok' };
  if (['photos_filled', 'photos_partial', 'photo_fill_failed'].includes(String(photos.status))) return json({ok:true,status:'no_pending_generations',rerendered,probe,photos});
  await beat.step('synthetic', { photos: String(photos.status) });
  const synthetic = await runSyntheticOnce(db).catch((e) => ({ status: 'failed', error: String(e).slice(0, 120) }));
  await beat.step('done', { synthetic: String((synthetic as { status?: unknown }).status) });
  return json({ok:true,status:'no_pending_generations',rerendered,probe,photos,synthetic});
};
