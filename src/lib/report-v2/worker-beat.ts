/**
 * report-v2-worker の起動ごとの進み具合の記録 (2026-12-10)。
 * 作り直しが外から見えないまま止まった (Vercel のログを見られない) ため、起動ごとに 1 行を残して
 * `GET /api/report-v2/synthetic-latest?worker=1` で読めるようにする。
 * 残すのは段階名・行の種類・時間・エラーコードだけ (uid・氏名・本文・鍵は入れない)。最新 30 件だけ残す。
 */
import { SYN_UID } from './synthetic-fixture';

type Db = { from: (t: string) => any };
export type BeatEvent = { ev: string; kind?: string; ms?: number; n?: number; error?: string };

export const WORKER_BEAT_PREFIX = 'worker-run:';
const KEEP = 30;
const MAX_EVENTS = 60;

export async function startBeat(db: Db): Promise<{ add: (e: BeatEvent) => Promise<void>; step: (s: string, extra?: Record<string, unknown>) => Promise<void> }> {
  const at = new Date().toISOString();
  const t0 = Date.now();
  const state: { at: string; deployment: string | null; step: string; ms: number; events: BeatEvent[]; extra?: Record<string, unknown> } = {
    at, deployment: (process.env.VERCEL_DEPLOYMENT_ID || '').slice(0, 40) || null, step: 'start', ms: 0, events: [],
  };
  let id: string | null = null;
  try {
    const r = await db.from('report_v2_versions').insert({ diagnostic_user_id: SYN_UID, source_key: `${WORKER_BEAT_PREFIX}${at}`, status: 'failed',
      attempt_count: 1, started_at: at, generation: state, error: 'worker_beat' }).select('id').maybeSingle();
    id = r.data?.id ?? null;
    // 古い記録を消す (最新 KEEP 件だけ残す)
    const old = await db.from('report_v2_versions').select('id').eq('diagnostic_user_id', SYN_UID).like('source_key', `${WORKER_BEAT_PREFIX}%`)
      .order('started_at', { ascending: false }).range(KEEP, KEEP + 200);
    const ids = ((old.data ?? []) as { id: string }[]).map((x) => x.id);
    if (ids.length) await db.from('report_v2_versions').delete().in('id', ids);
  } catch { /* 記録の失敗で worker を止めない */ }
  const flush = async () => {
    if (!id) return;
    state.ms = Date.now() - t0;
    try { await db.from('report_v2_versions').update({ generation: state, completed_at: new Date().toISOString() }).eq('id', id); } catch { /* 同上 */ }
  };
  return {
    add: async (e) => { if (state.events.length < MAX_EVENTS) state.events.push(e); await flush(); },
    step: async (s, extra) => { state.step = s; if (extra) state.extra = { ...(state.extra ?? {}), ...extra }; await flush(); },
  };
}
