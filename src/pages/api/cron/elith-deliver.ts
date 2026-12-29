/**
 * 夜間の Elith 納品ラップ cron。
 *
 *   GET /api/cron/elith-deliver   (Bearer CRON_SECRET / 手動確認は ADMIN_API_KEY)
 *
 * 【なぜ 23:00 か】Elith 側が毎日深夜バッチで取り込むため、こちらは**毎日 23:00 (JST)** に
 * 「条件が揃ったもの」を納品ラップして S3 (本番 Elith 受け取り位置=バケット直下) へ書き出す
 * (発注者指示 2026-09-24)。スケジュールは `vercel.json` の `crons` (`0 14 * * *` = 14:00 UTC = 23:00 JST)。
 *
 * 【対象】契約者 (`elith.plan_formats` に登録があるプラン) と、支払済みの単品
 * 「AI疾病予防報告書（1回）」の購入者 (2026-12-29)。スペシャルアカウントは対象外
 * (管理画面のボタンだけ)。`?dry=1` を付けると対象者と理由だけを返し、何も書かない。
 * **`skipDelivered:true`** で、既に納品済みの回は Elith へ再送しない (毎晩の重複取り込みを防ぐ)。
 *
 * 【冪等】同一 (uid, bundle_date, delivery_prefix) は `elith_deliveries` で既納品と判定しスキップ。
 */
import type { APIRoute } from 'astro';
import { getS3Config } from '../../../lib/s3';
import { deliverReadySpecialAccounts } from '../../../lib/elith-delivery';

export const prerender = false;

/** 揃った人数によっては時間がかかるので余裕を持たせる (scan-worker と同方針)。 */
export const config = { maxDuration: 800 };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/**
 * **誰でも叩けてはいけない。** Vercel Cron は `Authorization: Bearer <CRON_SECRET>` で呼ぶ。
 * 手で叩いて確かめられるよう `ADMIN_API_KEY` も受け付ける。鍵が 1 つも無い本番は拒否 (fail-closed)。
 * (`scan-worker.ts` の authorized と同一。)
 */
function authorized(request: Request): boolean {
  const cron = import.meta.env.CRON_SECRET;
  const admin = import.meta.env.ADMIN_API_KEY;
  const m = /^Bearer\s+(.+)$/i.exec((request.headers.get('authorization') || '').trim());
  const token = m?.[1];
  if (!cron && !admin) return import.meta.env.DEV === true;
  return !!token && (token === cron || token === admin);
}

export const GET: APIRoute = async ({ request, url }) => {
  if (!authorized(request)) return json({ ok: false, error: 'unauthorized' }, 401);

  const cfg = getS3Config();
  if (!cfg) return json({ ok: false, error: 's3_not_configured', detail: 'AWS_REGION 未設定' }, 400);

  // 納品先は本番 (バケット直下)。元ファイルは AWS_S3_PREFIX。
  const deliveryPrefix = '';
  const sourcePrefix = cfg.prefix ?? 'scan-accuracy-test/';

  const started = Date.now();
  try {
    const summary = await deliverReadySpecialAccounts({ deliveryPrefix, sourcePrefix, skipDelivered: true, dryRun: url.searchParams.get('dry') === '1' });
    return json({ ok: true, elapsed_ms: Date.now() - started, ...summary });
  } catch (e) {
    return json(
      { ok: false, error: 'deliver_failed', detail: String((e as { message?: string })?.message ?? e) },
      502,
    );
  }
};
