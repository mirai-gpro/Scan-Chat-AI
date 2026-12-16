/**
 * admin: Elith 受領 JSON を画面から上げて、**本番と同じ処理**で AI疾病予防報告書 V2 を 1 回作って返す
 * (2026-12-16 発注者指示「S3 にも Git にも置かずに、本番の処理フローで血液検査のみの報告書を試したい」)。
 *
 *   POST /api/admin/report-v2/try   (multipart: report_text, [blood_test], received, name)
 *
 * - **認可は管理者の session だけ** (`resolveViewer` → `viewer.isAdmin`)。`ADMIN_API_KEY` は使わない。
 * - 処理は worker の本番生成 (`live-run.ts`) と同じ: 本番の Gemini で文選び・写真の設計、本番の画像 API で写真、
 *   同じ組版と全文照合。**違うのは取得元だけ** (S3 でなくメモリ上の `MemorySource`)。
 * - **どこにも保存しない** (S3・DB・Git・ログに本文を書かない)。結果の紙面は応答で返すだけ。
 * - uid は 1 回ごとの使い捨て (実在の利用者に紐づけない)。
 */
import type { APIRoute } from 'astro';
import { createHash, randomUUID } from 'node:crypto';
import { resolveViewer } from '../../../../lib/viewer';
import { refreshConfig, cfg } from '../../../../lib/app-config';
import { runReportV2 } from '../../../../lib/report-v2/pipeline';
import { geminiTransport, REPORT_V2_DEFAULT_MODEL } from '../../../../lib/report-v2/llm';
import { reportImageClient } from '../../../../lib/report-v2/image-probe';
import { MemorySource } from '../../../../lib/report-v2/synthetic-fixture';
import { saveBarHtml } from '../../../../lib/report-v2/save-bar';

export const prerender = false;
/** 文選び + 写真の設計 + 写真の生成を直列に呼ぶので長めに取る (worker と同じ)。 */
export const config = { maxDuration: 800 };

const MAX_BYTES = 2 * 1024 * 1024;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const page = (title: string, body: string, status = 200) =>
  new Response(`<!doctype html><html lang="ja"><meta charset="utf-8"><title>${esc(title)}</title><body style="font-family:sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.7"><h1 style="font-size:1.25rem">${esc(title)}</h1>${body}<p><a href="/admin/report-v2-try">戻る</a></p></body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' } });

async function readJson(f: FormDataEntryValue | null): Promise<{ ok: true; json: unknown } | { ok: false; error: string } | null> {
  if (!f || typeof f === 'string' || f.size === 0) return null;
  if (f.size > MAX_BYTES) return { ok: false, error: 'ファイルが大きすぎます (2MB まで)' };
  try { return { ok: true, json: JSON.parse(await f.text()) }; } catch { return { ok: false, error: 'JSON として読めません' }; }
}

export const POST: APIRoute = async (ctx) => {
  const viewer = await resolveViewer(ctx);
  if (!viewer.isAdmin) return new Response('Not found', { status: 404 });
  const apiKey = import.meta.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) return page('作成できません', '<p>GEMINI_API_KEY が設定されていません。</p>', 500);

  let form: FormData;
  try { form = await ctx.request.formData(); } catch { return page('作成できません', '<p>送信内容を読めませんでした。</p>', 400); }
  const report = await readJson(form.get('report_text'));
  if (!report) return page('作成できません', '<p>report_text.json を選んでください。</p>', 400);
  if (!report.ok) return page('作成できません', `<p>report_text.json: ${esc(report.error)}</p>`, 400);
  const blood = await readJson(form.get('blood_test'));
  if (blood && !blood.ok) return page('作成できません', `<p>blood_test.json: ${esc(blood.error)}</p>`, 400);
  const received = String(form.get('received') ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(received)) return page('作成できません', '<p>受領日を指定してください。</p>', 400);
  const gen = received.replace(/-/g, '_');
  const name = String(form.get('name') ?? '').trim().slice(0, 40) || '（お名前）';

  const files = [{ side: 'output' as const, relativeKey: `date/${gen}/report_text.json`, json: report.json }];
  if (blood?.ok) files.push({ side: 'output' as const, relativeKey: `date/${gen}/blood_test.json`, json: blood.json });

  await refreshConfig();
  const llm = await geminiTransport(apiKey, import.meta.env.REPORT_V2_MODEL || REPORT_V2_DEFAULT_MODEL, () => {});
  const t0 = Date.now();
  // 受領ファイルが本文だけの回は「完成した受領世代」(2 ファイル以上) にならないので、受領日を明示して選ぶ。
  const r = await runReportV2(new MemorySource(files as never), {
    uid: randomUUID(), displayName: name, synthetic: false, allowRealPatientData: true, llm,
    ...(blood?.ok ? { mode: 'normal' as const } : { mode: 'reproduce' as const, generation: gen }),
    visuals: { imageClient: (await reportImageClient())?.client ?? null },
    assets: { wellfortLogo: '/wellfort_logo.png', welltectLogo: '/welltect_logo.png' },
  });
  const sec = Math.round((Date.now() - t0) / 1000);
  if (!r.html) {
    return page('紙面を作れませんでした', `<p>状態: ${esc(r.generation.status)} / 理由: ${esc(String(r.generation.error ?? ''))}</p><p>処理時間 ${sec} 秒</p>`, 422);
  }
  const issues = r.generation.unresolved.map((u) => u.code);
  const note = `<div style="font:13px/1.6 sans-serif;background:#fff8e6;border-bottom:1px solid #e0c98a;padding:8px 16px" class="no-print">試作 (保存されていません)｜状態: ${esc(r.generation.status)}｜処理 ${sec} 秒${issues.length ? `｜要確認: ${esc(issues.join(', '))}` : ''}</div><style>@media print{.no-print{display:none}}</style>`;
  const body = r.html;
  const bar = saveBarHtml('', String(cfg('ui.save_steps') ?? ''));
  const html = body.replace(/<body([^>]*)>/, (m) => m + note + bar).replace('</body>', '<script src="/report-v2-print.js" defer></script></body>');
  const hashes = [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`).join(' ');
  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'content-security-policy': `default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'self' ${hashes}; connect-src 'self'; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'` },
  });
};
