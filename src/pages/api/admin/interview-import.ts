/**
 * POST /api/admin/interview-import — 送り先の診断ユーザーID を指定して、
 * AI問診の回答を Elith 納品元 (`LifestyleQuestionnaireData`) へ書き出す管理者専用の口。
 *
 * 認可: Bearer `ADMIN_API_KEY` (UI は wellfort-site `/admin/interview-import`・中継経由)。
 *
 * 【なぜ別の口か (2026-12-05・発注者指示)】
 *   `/api/interview/export` は本人経路で、2026-09-30 (§19.4) から**ログイン中の本人の uid にしか書かない**。
 *   紙の問診票しか無い人 (本人がまだログインしていない人を含む) の回答を管理者が入れる手段が無かった。
 *   本人経路は 1 行も変えず、こちらを足す。
 *
 * body:
 *   {
 *     diagnosticUserId: string,   // 送り先 (必須・UUID)。スペシャルアカウントか app_users に在ること
 *     completedOn: 'YYYY-MM-DD',  // 問診の実施日 (必須・未来不可)。Elith の test_date になる。今日へ落とさない
 *     answers: Record<設問ID, 回答>,
 *     dryRun?: boolean,           // true なら書かずに検査結果と出来上がる内容だけ返す
 *     triggeredByEmail?: string,  // 中継がサーバ検証した admin メール。digest にしてログへ (現物は残さない)
 *   }
 *
 * 守ること:
 *   - **年齢・性別は受け取らない** (サーバで取り直す = 本人経路と同じ `resolveTargetSubject`)。
 *     スペシャルアカウントは登録した生年月日・性別が使われる
 *   - 回答の形は `interview-admin-import.ts` が検査する (fail-closed)
 *   - S3 が未設定なら 503 (黙ってプレビューを「成功」に見せない)
 *   - 書けたら完了記録 (`interview_completions`) も残す — ダッシュボードの進捗が「完了」になる
 *   - 同じ人・同じ実施日で書き直すと同じキーに上書きされる (やり直しても増えない)
 */
import type { APIRoute } from 'astro';
import { isAdminAuthorized } from '../../../lib/api-auth';
import { adminIdentity } from '../../../lib/admin-identity';
import { refreshConfig } from '../../../lib/app-config';
import { isSpecialAccount } from '../../../lib/special-accounts';
import { getServerSupabase } from '../../../lib/supabase';
import { resolveTargetSubject } from '../../../lib/target-subject';
import { buildElithInterviewBundle } from '../../../lib/interview-export';
import { recordInterviewCompletion } from '../../../lib/interview-completion';
import { getS3Config, isS3Configured, putFiles } from '../../../lib/s3';
import { checkImportAnswers, isPastOrTodayDate } from '../../../lib/interview-admin-import';
import { ensureAppUserRow } from '../../../lib/app-user-placeholder';

export const prerender = false;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** 送り先が実在する診断ユーザーか (打ち間違いで空の ID へ書かないため) */
async function isKnownSubject(uid: string): Promise<'yes' | 'no' | 'unavailable'> {
  if (isSpecialAccount(uid)) return 'yes';
  const sb = getServerSupabase();
  if (!sb) return 'unavailable';
  try {
    const { data, error } = await sb
      .schema('diagnosis')
      .from('app_users')
      .select('diagnostic_user_id')
      .eq('diagnostic_user_id', uid)
      .maybeSingle();
    if (error) return 'unavailable';
    return data ? 'yes' : 'no';
  } catch {
    return 'unavailable';
  }
}

export const POST: APIRoute = async ({ request }) => {
  if (!isAdminAuthorized(request)) return json({ ok: false, error: 'unauthorized' }, 401);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'invalid_json' }, 400);
  }

  const uid = str(body.diagnosticUserId)?.toLowerCase();
  if (!uid || !UUID_RE.test(uid)) return json({ ok: false, error: 'invalid_diagnostic_user_id' }, 400);

  const completedOn = str(body.completedOn);
  if (!isPastOrTodayDate(completedOn)) {
    return json({
      ok: false, error: 'invalid_completed_on',
      detail: '問診の実施日を YYYY-MM-DD で入れてください (実在する日付・未来は不可)',
    }, 400);
  }

  const check = checkImportAnswers(body.answers);
  if (!check.ok) {
    return json({ ok: false, error: 'invalid_answers', problems: check.problems }, 400);
  }

  // スペシャルアカウントの一覧は app_config にあるので、読んでから判定する
  await refreshConfig(true).catch(() => undefined);
  const known = await isKnownSubject(uid);
  if (known === 'unavailable') return json({ ok: false, error: 'lookup_unavailable' }, 503);
  if (known === 'no') {
    return json({
      ok: false, error: 'unknown_diagnostic_user_id',
      detail: 'スペシャルアカウントにも app_users にも無い ID です。打ち間違いを確認してください',
    }, 404);
  }

  const subject = await resolveTargetSubject(uid);
  const completedAt = Date.parse(`${completedOn}T00:00:00+09:00`);
  const diagnosticId = crypto.randomUUID();
  const cfg = getS3Config();
  const bundle = buildElithInterviewBundle(
    {
      diagnosticId,
      diagnosticUserId: uid,
      clientId: uid,
      dateOfBirth: subject.dateOfBirth, // 年齢算出のみ (JSON には載らない)
      sex: subject.sex,
      answers: check.answers,
      completedAt,
      exportedAt: new Date(),
    },
    cfg?.prefix ?? '',
  );

  const summary = {
    key: bundle.jsonKey,
    test_date: bundle.testDate,
    subject: bundle.json.subject, // 性別と年齢だけ (生年月日は返さない)
    answer_count: bundle.json.data.answer_count,
    answers: bundle.json.data.answers.map((a) => ({
      id: a.id, section: a.section_title, question: a.question, answer: a.answer_label,
    })),
    missing: check.missing,
    off_option: check.offOption,
    multi_on_single: check.multiOnSingle,
  };

  if (body.dryRun === true) return json({ ok: true, dryRun: true, ...summary });

  if (!isS3Configured() || !cfg) return json({ ok: false, error: 's3_not_configured' }, 503);

  // 本人のサインイン前のスペシャルアカウントは `app_users` の行がまだ無く、完了記録
  // (`interview_completions`) と Elith 納品の履歴が外部キー違反で書けない。ID 1 列だけの
  // 行を用意する (既存行は上書きしない・`app-user-placeholder.ts`)。
  // **スペシャルアカウントのときだけ**作る — 任意の ID に行を作れる口にしない。
  if (isSpecialAccount(uid)) {
    const sb = getServerSupabase();
    if (!sb) return json({ ok: false, error: 'supabase_not_configured' }, 503);
    const appUser = await ensureAppUserRow(sb, uid);
    if (!appUser.ok) return json({ ok: false, error: 'app_user_failed', detail: appUser.detail }, 500);
  }

  try {
    await putFiles(bundle.files);
  } catch (e) {
    console.error('[admin/interview-import] S3 書き出し失敗:', e instanceof Error ? e.message : e);
    return json({ ok: false, error: 's3_put_failed' }, 502);
  }

  const recorded = await recordInterviewCompletion(uid, {
    completedAt,
    answeredCount: summary.answer_count,
    diagnosticId,
  });

  const by = await adminIdentity(str(body.triggeredByEmail));
  console.log('[admin/interview-import] 書き出し',
    JSON.stringify({ key: bundle.jsonKey, answers: summary.answer_count, recorded, by }));

  return json({ ok: true, dryRun: false, recorded, ...summary });
};
