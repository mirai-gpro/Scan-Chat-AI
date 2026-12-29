/**
 * **支払済みの単品購入 (AI疾病予防報告書) を wellfort-site から引く** (読み取りのみ・サーバ間)。
 *
 * 単品は契約行を作らないので `app_bridge.subscription` には載らない。
 * `app_bridge` に足さない理由 = 本番では anon で読めるため (wellfort-site
 * `src/pages/api/internal/report-purchases.ts` の冒頭)。
 *
 * 鍵は既存の共有鍵 (こちらの `ADMIN_API_KEY` = 先方の `SCAN_CHAT_AI_API_KEY`)。
 * **引けない回は納品しない** (fail-closed) が、**「0 件」とは区別して理由を返す**。
 */
import { adminApiKey } from './api-auth';
import type { SinglePurchase } from './elith-entitlement';

const ENDPOINT = 'https://www.wellfort.co.jp/api/internal/report-purchases';
const TIMEOUT_MS = 15_000;
/**
 * www.wellfort.co.jp は Vercel の bot 対策が**時々**確認画面 (403・Retry-After: 30) を挟む
 * (2026-12-29 本番で実測)。先方が示す待ち時間に従って出し直す。鍵違いの 401 は出し直さない。
 */
const MAX_RETRIES = 3;
const MAX_WAIT_MS = 30_000;

export type SinglePurchaseResult =
  | { ok: true; purchases: SinglePurchase[]; unlinked: number }
  | { ok: false; reason: string };

/** @param opts.retry 待ってよい呼び出しだけ true (夜間 cron)。画面からの操作は待たせない。 */
export async function fetchSinglePurchases(opts: { retry?: boolean } = {}): Promise<SinglePurchaseResult> {
  const key = adminApiKey();
  if (!key) return { ok: false, reason: 'ADMIN_API_KEY 未設定' };
  for (let attempt = 0; ; attempt++) {
    const r = await fetchOnce(key);
    if (r.ok || r.retryAfterMs === null || !opts.retry || attempt >= MAX_RETRIES) {
      return r.ok ? r : { ok: false, reason: r.reason };
    }
    await new Promise((done) => setTimeout(done, r.retryAfterMs ?? 0));
  }
}

type Attempt = Extract<SinglePurchaseResult, { ok: true }> | { ok: false; reason: string; retryAfterMs: number | null };

async function fetchOnce(key: string): Promise<Attempt> {
  try {
    const res = await fetch(ENDPOINT, {
      headers: { authorization: `Bearer ${key}` },
      redirect: 'error', // 鍵を別の宛先へ転送しない
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const challenged = res.headers.get('x-vercel-mitigated') !== null;
      const retryable = challenged || res.status === 429 || res.status >= 500;
      const wait = Number(res.headers.get('retry-after') ?? 5) * 1000;
      return {
        ok: false,
        reason: `HTTP ${res.status}${challenged ? ' (Vercel の bot 対策)' : ''}`,
        retryAfterMs: retryable ? Math.min(Number.isFinite(wait) ? wait : 5_000, MAX_WAIT_MS) : null,
      };
    }
    const body = (await res.json()) as { ok?: boolean; purchases?: unknown; unlinked?: unknown };
    if (body?.ok !== true || !Array.isArray(body.purchases)) return { ok: false, reason: '応答を解釈できません', retryAfterMs: null };
    const purchases = (body.purchases as Record<string, unknown>[]).map((p) => ({
      uid: String(p.diagnostic_user_id ?? '').trim().toLowerCase(),
      productId: String(p.product_id ?? '').trim().toLowerCase(),
      paidAt: String(p.paid_at ?? ''),
    }));
    return { ok: true, purchases, unlinked: Number(body.unlinked ?? 0) || 0 };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e), retryAfterMs: 5_000 };
  }
}
