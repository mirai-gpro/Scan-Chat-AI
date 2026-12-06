/**
 * V2 紙面の上に出す操作帯 (「PDF にして保存する」・ダッシュボードへ戻る)。
 * V1 の「手元に残す」(spec §4.4) を V2 へ移したもの。手順の正本は `save-steps.ts` (app_config `ui.save_steps` で差し替え可)。
 * - 紙面 (報告書の HTML) には入れない。配信時に `</body>` の前へ差し込み、印刷には出さない。
 * - 動きは `/report-v2-print.js` (CSP が script-src 'self' のためインラインにしない)。
 *   PC はボタンで印刷ダイアログを直接開く・スマホは端末の手順を開く。JS が動かなければ 4 端末とも見える。
 */
import { applySaveStepOverrides, type StepPart } from '../save-steps';

const esc = (x: unknown) => String(x ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const part = (p: StepPart) => typeof p === 'string' ? esc(p) : 'b' in p ? `<b>${esc(p.b)}</b>` : `<kbd>${esc(p.kbd)}</kbd>`;

export function saveBarHtml(prefix: string, stepsOverride: string): string {
  const guides = applySaveStepOverrides(stepsOverride);
  const g = guides.map((x) => `<section data-save-guide="${esc(x.key)}" data-kind="${esc(x.kind)}"><h2>${esc(x.heading)}</h2><ol>${
    x.steps.map((s) => `<li${s.opensDialog ? ' data-opens-dialog' : ''}>${s.parts.map(part).join('')}</li>`).join('')}</ol>${x.note ? `<p>${esc(x.note)}</p>` : ''}</section>`).join('');
  return `<style>
.v2bar{position:sticky;top:0;z-index:50;display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px 16px;background:#fff;border-bottom:1px solid #d9d4c8;font:15px/1.5 system-ui,"BIZ UDGothic","Hiragino Sans","Noto Sans JP",sans-serif;color:#1F2A30}
.v2bar a{color:#1E6B71;font-weight:700;text-decoration:none}
.v2bar button{min-height:44px;padding:8px 18px;border:0;border-radius:8px;background:#287F86;color:#fff;font:inherit;font-weight:700;cursor:pointer}
.v2steps{background:#fff;border-bottom:1px solid #d9d4c8;padding:8px 16px 14px;font:15px/1.7 system-ui,"BIZ UDGothic","Hiragino Sans","Noto Sans JP",sans-serif;color:#1F2A30}
.v2steps h2{font:700 15px/1.5 inherit;margin:10px 0 2px;color:#1F2A30}.v2steps ol{margin:0;padding-left:1.4em}.v2steps p{margin:2px 0;font-size:14px}
.v2steps kbd{border:1px solid #9aa;border-radius:4px;padding:0 5px;font:inherit}
@media print{.v2bar,.v2steps{display:none!important}}
</style>
<div class="v2bar" role="toolbar"><a href="${esc(prefix)}/dashboard">← ダッシュボード</a><button type="button" data-save-go>PDF にして保存する</button></div>
<div class="v2steps" data-save-steps>${g}</div>`;
}
