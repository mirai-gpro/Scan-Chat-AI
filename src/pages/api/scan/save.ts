/**
 * POST /api/scan/save
 *
 * ユーザーがアプリ内でスキャンし、画面で確認まで済ませた検査票を保存する。
 * これが入るまで、**スキャン結果はアプリの DB に 1 行も残っていなかった**
 * (Elith 用に S3 へ書き出すだけだった)。設計は `src/lib/scan-persist.ts` の冒頭。
 *
 * 入力  { markdownClean: string, pageCount?: number, examDate?: string,
 *         originalKeys?: (string|null)[] }
 * 出力  { ok: true, artifact_id, test_date, date_source, measurements, originals }
 *
 * 【原本の保存 2026-12-05・発注者指示「案B」】`originalKeys` は送信したページの
 * `scan-uploads/` キー (紙の順・S3 へ上がらなかったページは null)。保存が確定したあと
 * `keepScanOriginals()` が原本バケットへ写し `test_artifact_files` に載せる。
 * **原本の保存に失敗しても検査結果の保存は取り消さない** (件数を `originals` で返す)。
 *
 * **本人の行としてしか保存しない。** 保存先の uid は Cookie から解決したものだけを使い、
 * リクエストの本文からは受け取らない (他人の検査結果を作れてしまうため)。
 */
import type { APIRoute } from 'astro';
import { resolveViewer } from '../../../lib/viewer';
import { denyReadOnlyWrite, denyUnlessShareScope, denyDemoWrite } from '../../../lib/write-guard';
import { logShareApiEvent } from '../../../lib/share-access';
import { getServerSupabase } from '../../../lib/supabase';
import { saveScanResult } from '../../../lib/scan-persist';
import { isSpecialAccount } from '../../../lib/special-accounts';
import { refreshConfig } from '../../../lib/app-config';
import { viewModeFromRequest } from '../../../lib/view-mode';
import {
  keepScanOriginals, normalizeScanOriginalKeys, describeScanOriginals,
  type KeepScanOriginalsResult,
} from '../../../lib/scan-originals';

export const prerender = false;
/**
 * 原本の写し (1 枚最大 40 MB・東京リージョンとの往復) を同じ応答の中で済ませるため、
 * 既定の 60 秒から延ばす。写しには締め切り (`ORIGINALS_BUDGET_MS`) を設ける。
 */
export const config = { maxDuration: 300 };
const ORIGINALS_BUDGET_MS = 240_000;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export const POST: APIRoute = async (ctx) => {
  const startedAt = Date.now();
  const viewer = await resolveViewer(ctx);
  /*
   * `?u=` は admin の代理表示専用。**保存には使わない** — 代理表示中に保存すると
   * 相手の検査結果を勝手に作ることになる。自分の uid だけを保存先にする。
   */
  /*
   * **代理表示中は書かせない**（2026-09-30・仕様書 §12.5 / §38-U27）。
   * `selfUid` を使っていても、それは **admin 本人へ書く**ということなので read-only ではない。
   */
  const denied = denyReadOnlyWrite(viewer);
  if (denied) return denied;
  /*
   * **共有は scope に `scan` があるときだけ**（§17.2）。share 以外では何もしない。
   */
  const scoped = denyUnlessShareScope(viewer, 'scan');
  if (scoped) return scoped;
  /*
   * 【2026-09-30・§20.3】`viewer.selfUid` → **`viewer.writeTargetUid`**。
   * `selfUid` は**共有セッションでは null** なので、そのままだと共有相手が
   * スキャンを送っても **401 で 1 行も保存されない**（共有の目的が果たせない）。
   * `writeTargetUid` は self なら本人・share なら共有リンクの対象で、
   * **代理表示は上の `denyReadOnlyWrite` で既に止まっている**。
   */
  const uid = viewer.writeTargetUid;
  if (!uid) return json({ ok: false, error: 'not_signed_in' }, 401);

  /*
   * ── デモ表示中は本番へ保存しない（PR-D・§4.4 / 裁定 4）─────────────
   *
   * ここは `test_artifacts` / `measurements` / `measurement_values` を書く。
   * デモの画面は `shouldUseDemoData()` が**ダミーを出す**ので、書いた行は
   * **本人にも見えない本物の行**として増えるだけになる。
   *
   * **擬似成功を足さない**（裁定 4）— `ok: true` を返さず 403 で止める。
   * 実データで試す必要がある人には Real（スペシャル）資格を付けて Real 表示で使う。
   *
   * **app_config を読んでから判定する**（`isDemoAccount()` が
   * `demo.account_uids` を読むので、未取得のままだと資格が無いと見えてゲートが開く）。
   * 下の `isSpecialAccount()` もこの 1 回で足りる。
   */
  await refreshConfig();
  const demoBlocked = denyDemoWrite(viewer, viewModeFromRequest(ctx, viewer).effectiveMode);
  if (demoBlocked) return demoBlocked;

  /*
   * **「AI スキャンを利用した」の記録はここ**（§26.1 の `scan_use`）。
   * `/scan` を開いただけでは記録しない — **利用と閲覧は意味が違う**。
   * 紐付けは `locals.share`（middleware しか書かない）から取るので、
   * **クライアントから ID を受け取らない**。share 以外では何もしない。
   */
  await logShareApiEvent(ctx, 'scan_use', '/api/scan/save');

  let body: Record<string, unknown>;
  try {
    body = (await ctx.request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'invalid_json' }, 400);
  }

  const markdownClean = typeof body.markdownClean === 'string' ? body.markdownClean : '';
  if (!markdownClean.trim()) return json({ ok: false, error: 'markdownClean is required' }, 400);

  const sb = getServerSupabase();
  if (!sb) return json({ ok: false, error: 'supabase_not_configured' }, 503);

  /*
   * スペシャルアカウント (複数年取り込み) では、受診日を読めなかった回を
   * 今日の日付で積むと、別の年が同じ date フォルダへ畳まれて Elith 納品が
   * 1 年に潰れる (§4.3-1 / §9)。**保存する前に**受診日の読み取り可否で差し戻す。
   * 通常の利用者 (単発の 1 回) には効かせない。
   */
  // app_config は上のデモ判定の前に読んである（1 リクエストで 2 回読まない）。
  const requireReadableDate = isSpecialAccount(uid);

  try {
    const r = await saveScanResult(sb as never, {
      diagnosticUserId: uid,
      markdownClean,
      pageCount: typeof body.pageCount === 'number' ? body.pageCount : 1,
      examDate: typeof body.examDate === 'string' ? body.examDate : null,
      requireReadableDate,
    });
    if (r.blocked) {
      // 保存していない。クライアントは受診日を出して回を先へ進ませない (§4.3-1)。
      return json(
        { ok: false, error: r.blocked, date_source: r.dateSource, test_date: r.testDate },
        422,
      );
    }
    /*
     * ── 原本を残す (案B) ───────────────────────────────────────
     * **保存が確定した検査にだけ**付ける。キーは形の完全一致検査を
     * `fetchScanUploadBytes` が持つので、ここでは件数と順番だけ整える。
     */
    let originals: KeepScanOriginalsResult | null = null;
    const originalKeys = normalizeScanOriginalKeys(body.originalKeys);
    if (r.artifactId && originalKeys.length > 0) {
      originals = await keepScanOriginals(sb, {
        artifactId: r.artifactId,
        diagnosticUserId: uid,
        testDate: r.testDate,
        keys: originalKeys,
        deadline: startedAt + ORIGINALS_BUDGET_MS,
      });
      if (originals.stored + originals.already < originals.total) {
        // **黙って落とさない**。キーも中身も出さず件数と理由だけ残す。
        console.error(
          `[scan/save] 原本を全部は残せませんでした (artifact=${r.artifactId}): ${describeScanOriginals(originals)} ${originals.errors.join(' | ')}`,
        );
      }
    }
    return json({
      ok: true,
      artifact_id: r.artifactId,
      test_date: r.testDate,
      date_source: r.dateSource,
      measurements: r.measurements,
      originals: originals
        ? {
          total: originals.total,
          stored: originals.stored + originals.already,
          missing: originals.missing,
          failed: originals.failed + originals.timedOut,
        }
        : null,
    });
  } catch (err) {
    return json({ ok: false, error: String(err instanceof Error ? err.message : err) }, 500);
  }
};
