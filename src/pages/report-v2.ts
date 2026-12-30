/**
 * V2 document viewing route. Uses existing resolveViewer owner/admin/share auth.
 * HTML was produced by our deterministic report-v2 renderer and stored privately.
 * Admins can preview needs_review; public only sees ready when rollout flag is on.
 */
import type {APIRoute} from 'astro';
import {resolveViewer, viewerPathPrefix} from '../lib/viewer';
import {refreshConfig, cfg} from '../lib/app-config';
import {saveBarHtml} from '../lib/report-v2/save-bar';
import {withChecks} from '../lib/report-v2/checks-inject';
import {createHash} from 'node:crypto';
import {viewModeFromRequest, shouldUseDemoData} from '../lib/view-mode';
import {SYN_UID} from '../lib/report-v2/synthetic-fixture';
import {getServerSupabase} from '../lib/supabase';
import {pickV2ForLatestReceipt} from '../lib/report-v2/pick-version';
export const prerender = false;
export const GET: APIRoute = async (ctx) => {
  const v = await resolveViewer(ctx);
  // V1 は廃止 (2026-12-06)。報告書は V2 だけ。公開スイッチは置かない (利用者は ready、管理者は ready/needs_review)。
  if (!v.uid) return new Response(null,{status:302,headers:{location:'/report','cache-control':'no-store'}});
  await refreshConfig();
  const demo = shouldUseDemoData(v.uid, viewModeFromRequest(ctx, v).effectiveMode);
  const sb = getServerSupabase();
  if (!sb) return new Response('Report service unavailable',{status:503,headers:{'cache-control':'no-store'}});
  const db = sb.schema('diagnosis') as any;
  const statuses = v.isAdmin ? ['ready','needs_review'] : ['ready'];
  // 管理者だけ: ?run=reproduce で実データの見本再現 (固定した受領世代) の版を見る。利用者には出さない。
  //   &view=compare で A (Elith 原文) / B (Gemini 原稿) / C (紙面) の突き合わせ結果。
  const reproduce = v.isAdmin && ctx.url.searchParams.get('run') === 'reproduce';
  if (reproduce && ctx.url.searchParams.get('view') === 'compare') return compareView(db, v.uid);
  let data: { html: string | null } | null = null, error = false;
  if (reproduce) {
    const r = await db.from('report_v2_versions').select('html,status,source_key').eq('diagnostic_user_id',v.uid)
      .or('source_key.like.reproduce:*,source_key.like.revised:*:reproduce:*').in('status',statuses).order('completed_at',{ascending:false}).limit(1).maybeSingle();
    data = r.data; error = !!r.error;
  } else if (demo) {
    // デモ表示: 実在の人のデータは出さず、合成データから作った V2 の最新版を見せる。
    const r = await db.from('report_v2_versions').select('html,status,source_key').eq('diagnostic_user_id',SYN_UID)
      .like('source_key','synthetic:%').eq('status','ready').order('completed_at',{ascending:false}).limit(1).maybeSingle();
    data = r.data; error = !!r.error;
  } else {
    // V1 廃止後の既定: 最新の受領から作った版 (通常の生成・見本再現のうち新しいもの)。/report と同じ規則。
    const p = await pickV2ForLatestReceipt(db, v.uid, statuses);
    data = p.version; error = p.error;
  }
  if (error) return new Response('Report lookup failed',{status:503,headers:{'cache-control':'no-store'}});
  if (!data?.html) return notReady(viewerPathPrefix(v));
  // 操作帯 (PDF にして保存する) は紙面の外。保存済みの紙面には手を入れず、配信時に差し込む。
  const body = String(data.html);
  const bar = saveBarHtml(viewerPathPrefix(v), String(cfg('ui.save_steps') ?? ''));
  const html = withChecks(body.replace(/<body([^>]*)>/, (m) => m + bar)).replace('</body>', '<script src="/report-v2-print.js" defer></script></body>');
  // 紙面自身のインラインスクリプト (改ページの調整) は内容のハッシュで許可する。'unsafe-inline' にはしない。
  const hashes = [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`).join(' ');
  return new Response(html,{
    headers:{'content-type':'text/html; charset=utf-8','cache-control':'private, no-store',
      'x-content-type-options':'nosniff','referrer-policy':'no-referrer',
      'content-security-policy':`default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'self' ${hashes}; connect-src 'self'; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`}
  });
};

/** V2 がまだ無い回。V1 へは戻さない (廃止)。 */
function notReady(prefix: string): Response {
  const html = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI疾病予防報告書</title>
<style>body{font:16px/1.75 system-ui,"BIZ UDGothic","Hiragino Sans","Noto Sans JP",sans-serif;margin:0;background:#F7F5F0;color:#1F2A30}main{max-width:36rem;margin:15vh auto;padding:2rem;background:#fff;border-radius:12px}a{color:#287F86;font-weight:700}</style>
<main><h1 style="font-size:1.25rem">AI疾病予防報告書は準備中です</h1><p>報告書ができあがり次第、ダッシュボードからご覧いただけます。</p><p><a href="${prefix}/dashboard">ダッシュボードへ戻る</a></p></main></html>`;
  return new Response(html,{status:404,headers:{'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','referrer-policy':'no-referrer'}});
}

const esc = (x: unknown) => String(x ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** 管理者専用: 見本再現の A/B/C 突き合わせと入力対応の証跡。本文の抜粋を含むので利用者には出さない。 */
async function compareView(db: any, uid: string): Promise<Response> {
  const {data,error} = await db.from('report_v2_versions').select('status,source_key,completed_at,timings,meta:generation->reproduce,unresolved:generation->unresolved')
    .eq('diagnostic_user_id',uid).like('source_key','reproduce:%').order('started_at',{ascending:false}).limit(1).maybeSingle();
  if (error) return new Response('Report lookup failed',{status:503,headers:{'cache-control':'no-store'}});
  if (!data) return new Response('Not generated yet',{status:404,headers:{'cache-control':'no-store'}});
  const m = data.meta ?? {};
  const c = m.compare ?? { findings: [], byCategory: {}, references: {} };
  const rows = (c.findings ?? []).map((f: any) => `<tr><td>${esc(f.category)}</td><td>${esc(f.code)}</td><td>${esc(f.path)}</td><td>${esc(f.detail)}</td><td>${esc(f.excerpt)}</td></tr>`).join('');
  const link = Object.entries(m.link?.formats ?? {}).map(([k, x]: [string, any]) => `<tr><td>${esc(k)}</td><td>${esc(x.pin)}</td><td>${esc(x.method)}</td><td>${esc(JSON.stringify(x.candidates))}</td></tr>`).join('');
  const unresolved = (data.unresolved ?? []).map((u: any) => `<tr><td>${esc(u.code)}</td><td>${esc(u.path)}</td><td>${esc(u.message)}</td></tr>`).join('');
  const html = `<!doctype html><meta charset="utf-8"><title>V2 reproduce compare</title>
<style>body{font:14px/1.5 sans-serif;margin:24px}table{border-collapse:collapse;margin:8px 0 24px}td,th{border:1px solid #ccc;padding:4px 6px;vertical-align:top}th{background:#eef}</style>
<h1>V2 見本再現: A/B/C 突き合わせ (管理者のみ)</h1>
<p>状態 ${esc(data.status)} / 受領世代 ${esc(m.pins ? Object.keys(m.pins).length : 0)} format 固定 / 完了 ${esc(data.completed_at)}</p>
<p>件数 ${esc(JSON.stringify(c.counts))} / 分類 ${esc(JSON.stringify(c.byCategory))}</p>
<p>参考資料 ${esc(JSON.stringify(c.references))}</p>
<h2>入力の対応 (納品 ↔ 受領)</h2><p>受領時刻 ${esc(m.link?.receivedAt)} / 未証明 ${esc((m.link?.unproven ?? []).join(', '))} / 受領後の納品 ${esc((m.link?.afterReceipt ?? []).length)} 件</p>
<table><tr><th>format</th><th>固定</th><th>根拠</th><th>候補</th></tr>${link}</table>
<p>納品台帳 ${esc(JSON.stringify(m.link?.ledger ?? []))}</p>
<h2>未解決</h2><table><tr><th>code</th><th>path</th><th>message</th></tr>${unresolved}</table>
<h2>突き合わせの指摘</h2><table><tr><th>分類</th><th>code</th><th>path</th><th>detail</th><th>抜粋</th></tr>${rows}</table>
<h2>ファイル台帳 (使用/除外)</h2><table><tr><th>side</th><th>key</th><th>sha256</th><th>役割</th><th>理由</th></tr>${(m.manifest ?? []).map((r: any) => `<tr><td>${esc(r.sourcePrefix)}</td><td>${esc(r.relativeKey)}</td><td>${esc(String(r.sha256).slice(0, 16))}…</td><td>${esc(r.selectedRole)}</td><td>${esc(r.selectionReason ?? r.excludedReason)}</td></tr>`).join('')}</table>`;
  return new Response(html,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer',
    'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"}});
}
