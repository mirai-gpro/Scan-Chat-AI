/**
 * AI疾病予防報告書 V2 のチェックシートのチェック状態 (発注者指示 2026-12-09)。
 *
 * 画面の報告書 (`/report-v2`) のチェック欄を押すと、`/report-v2-checks.js` がここへ保存する。
 * PDF は同じ画面を印刷して作るので、読み込んだ最新の状態がそのまま PDF に載る。
 *
 * - 1 人 × 1 受領 = 1 行 (`diagnosis.report_v2_checks`)。受領は**サーバが決める** (最新の受領)。
 *   版 (改訂・組版の作り直し) が変わっても同じ受領なら引き継ぐ。
 * - 保存するのは欄のキー (位置と見出しから作った短いハッシュ) だけ。報告書の本文・氏名は受け取らない。
 * - 代理表示・共有閲覧・デモ表示では保存しない (読み出しはする。画面は端末の中でだけ切り替わる)。
 */
import type { APIRoute } from 'astro';
import { resolveViewer } from '../../../lib/viewer';
import { denyReadOnlyWrite, denyForShare, denyAnonymous, denyDemoWrite, isReadOnlyViewer } from '../../../lib/write-guard';
import { refreshConfig } from '../../../lib/app-config';
import { viewModeFromRequest, shouldUseDemoData } from '../../../lib/view-mode';
import { getServerSupabase } from '../../../lib/supabase';
import { latestReceiptKey } from '../../../lib/report-v2/pick-version';

export const prerender = false;

/** 欄のキー = 14 桁の 16 進 + "-" + 列番号 (`/report-v2-checks.js` の `keyOf`)。 */
const CHECK_KEY = /^[0-9a-f]{14}-\d{1,2}$/;
const MAX_CHECKS = 1000;

const NOTICE_READ_ONLY = '代理表示中のため、チェックは保存されません。';
const NOTICE_SHARE = '共有表示のため、チェックは保存されません。';
const NOTICE_DEMO = 'デモ表示中のため、チェックは保存されません。';

export const POST: APIRoute = async (ctx) => {
  const viewer = await resolveViewer(ctx);
  const denied = denyReadOnlyWrite(viewer);
  if (denied) return denied;
  const shared = denyForShare(viewer);
  if (shared) return shared;
  const unauth = denyAnonymous(viewer);
  if (unauth) return unauth;
  await refreshConfig().catch(() => undefined);
  const demoBlocked = denyDemoWrite(viewer, viewModeFromRequest(ctx, viewer).effectiveMode);
  if (demoBlocked) return demoBlocked;

  // JSON 以外は受けない (別のサイトのフォームから送らせない = ブラウザの事前確認を必ず通す)。
  if (!/^application\/json\b/i.test(ctx.request.headers.get('content-type') ?? '')) return json({ error: 'unsupported_media_type' }, 415);
  const body = (await ctx.request.json().catch(() => null)) as { checked?: unknown } | null;
  const raw = body?.checked;
  if (!Array.isArray(raw) || raw.length > MAX_CHECKS || !raw.every((k) => typeof k === 'string' && CHECK_KEY.test(k))) {
    return json({ error: 'invalid_checked' }, 400);
  }
  const checked = [...new Set(raw as string[])].sort();
  const uid = viewer.writeTargetUid;
  if (!uid || !/^[0-9a-f-]{36}$/i.test(uid)) return json({ error: 'invalid_user' }, 400);

  const sb = getServerSupabase();
  if (!sb) return json({ error: 'database_not_configured' }, 503);
  const db = sb.schema('diagnosis') as any;
  const r = await latestReceiptKey(db, uid);
  if (r.error) return json({ error: 'lookup_failed' }, 503);
  if (!r.key) return json({ error: 'no_report' }, 404);
  const { error } = await db.from('report_v2_checks')
    .upsert({ diagnostic_user_id: uid, receipt_key: r.key, checked, updated_at: new Date().toISOString() }, { onConflict: 'diagnostic_user_id,receipt_key' });
  if (error) return json({ error: 'save_failed' }, 503);
  return json({ ok: true, count: checked.length });
};

export const GET: APIRoute = async (ctx) => {
  const viewer = await resolveViewer(ctx);
  const unauth = denyAnonymous(viewer);
  if (unauth) return unauth;
  await refreshConfig().catch(() => undefined);
  const mode = viewModeFromRequest(ctx, viewer).effectiveMode;
  // デモ表示は合成データの報告書なので、実在の人の状態は読まない・保存もしない。
  if (shouldUseDemoData(viewer.uid, mode)) return json({ ok: true, checked: [], saveable: false, notice: NOTICE_DEMO });
  const notice = isReadOnlyViewer(viewer) ? NOTICE_READ_ONLY : viewer.kind === 'share' ? NOTICE_SHARE : null;
  const uid = viewer.uid;
  if (!uid) return json({ ok: true, checked: [], saveable: false, notice });
  const sb = getServerSupabase();
  if (!sb) return json({ error: 'database_not_configured' }, 503);
  const db = sb.schema('diagnosis') as any;
  const r = await latestReceiptKey(db, uid);
  if (r.error) return json({ error: 'lookup_failed' }, 503);
  if (!r.key) return json({ ok: true, checked: [], saveable: false, notice });
  const { data, error } = await db.from('report_v2_checks').select('checked')
    .eq('diagnostic_user_id', uid).eq('receipt_key', r.key).maybeSingle();
  // 表がまだ無い環境 (migration 未適用) でも報告書は開ける。保存できないことだけ伝える。
  if (error) return json({ ok: true, checked: [], saveable: false, notice: null, unavailable: true });
  const checked = (Array.isArray(data?.checked) ? data.checked : []).filter((k: unknown) => typeof k === 'string' && CHECK_KEY.test(k));
  return json({ ok: true, checked, saveable: !notice, notice });
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
  });
}
