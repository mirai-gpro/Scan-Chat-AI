/**
 * **2 分ごとに Elith の下りを取り込む** (2026-12-10 現在の `vercel.json` = `*/2 * * * *`)。
 * 当初は毎日 9:00 JST (`0 0 * * *`) だったが、PR #362 で受領と同時に報告書 V2 を作るため 2 分ごとへ変えた。
 *
 * Elith 側は毎日 0:00 JST に `wellfort-ai-input` を見て、新規があれば自動でバッチを回す
 * (1 件 ≒ 20 分・発注者確認 2026-09-17)。こちらは朝に見に行って取り込む。
 *
 * 【Vercel Cron は UTC】旧設定の 9:00 JST = **0:00 UTC** は `0 0 * * *` だった (現在は 2 分ごと)。
 *
 * 【「昨日ぶん」を取りに行かない】1 件 20 分なので、件数が増えた日は 0:00 起動でも
 * 9:00 を追い越す。日付で絞ると追い越したぶんが二度と拾われないので、
 * **「まだ取り込んでいないもの」**を対象にする (詳細は `elith-intake.ts` の冒頭)。
 * だから**走らない日があっても取り漏れにならない**。
 *
 * 本体は随時バッチ (`/api/admin/elith-intake`) と**同じ関数**。
 */
import type { APIRoute } from 'astro';
import { getServerSupabase } from '../../../lib/supabase';
import { runElithIntake } from '../../../lib/elith-intake';

export const prerender = false;
/** 件数ぶん回すので長めに取る。**`/api/scan` の 60s は触らない** (前景経路を巻き込まない)。 */
export const config = { maxDuration: 300 };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/**
 * **誰でも叩けてはいけない。** Vercel Cron は `Authorization: Bearer <CRON_SECRET>` を付ける
 * (vercel.com/docs/cron-jobs/manage-cron-jobs「Securing cron jobs」)。
 * 手で叩いて確かめられるよう `ADMIN_API_KEY` も受け付ける。
 * **鍵が 1 つも設定されていない本番は拒否する** (`scan-worker.ts` と同じ fail-closed)。
 */
function authorized(request: Request): boolean {
  const cron = import.meta.env.CRON_SECRET;
  const admin = import.meta.env.ADMIN_API_KEY;
  const m = /^Bearer\s+(.+)$/i.exec((request.headers.get('authorization') || '').trim());
  const token = m?.[1];
  if (!cron && !admin) return import.meta.env.DEV === true;
  return !!token && (token === cron || token === admin);
}

export const GET: APIRoute = async ({ request }) => {
  if (!authorized(request)) return json({ ok: false, error: 'unauthorized' }, 401);
  try {
    const r = await runElithIntake(getServerSupabase() as never, {});
    if (!r.ok) console.error('[elith-intake] 実行できませんでした:', r.error);
    else if (r.counts.failed || r.counts.needs_review) {
      // **黙って落とさない。** 人が見る必要があるものはログに残す (件数だけ・PII は出さない)。
      console.error(`[elith-intake] 要確認 ${r.counts.needs_review} 件 / 失敗 ${r.counts.failed} 件`);
      // Safe aggregate diagnostics: never print UID, folder path or raw DB error.
      // Several old S3 test folders can fail repeatedly and obscure a new receipt.
      const failureKinds: Record<string,number> = {};
      for (const item of r.items.filter(i => i.status === 'failed')) {
        const cause = String(item.result?.detail || item.reason || '');
        const kind = /foreign key|referenced.*not present/i.test(cause) ? 'unknown_user_fk'
          : /duplicate key|unique constraint/i.test(cause) ? 'duplicate'
          : /not-null|null value/i.test(cause) ? 'required_column'
          : /permission denied|row-level security/i.test(cause) ? 'db_permission'
          : item.result?.error === 'db_failed' ? 'db_other' : 'other_failure';
        failureKinds[kind] = (failureKinds[kind] || 0) + 1;
      }
      if (r.counts.failed) console.error('[elith-intake] failure kinds:', JSON.stringify(failureKinds));
    }
    return json(r, r.ok ? 200 : 503);
  } catch (e) {
    console.error('[elith-intake] 例外:', e instanceof Error ? e.message : e);
    return json({ ok: false, error: 'intake_failed', detail: e instanceof Error ? e.message : String(e) }, 502);
  }
};
