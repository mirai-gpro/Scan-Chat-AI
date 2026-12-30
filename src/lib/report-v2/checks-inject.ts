/**
 * チェック欄を画面で押せるようにする (発注者指示 2026-12-09)。保存済みの紙面には手を入れず、配信時に差し込む。
 * スクリプトは紙面の改ページ調整 (最後のインラインスクリプト) より**前**に置く — 調整が欄を続きのページへ移す前に
 * 欄の見出しを読むため (移った後に読むとキーが変わり、保存した状態が戻らない)。
 * 印刷 (PDF) では押せる見た目を消し、チェック済みの印だけを残す。
 */
export const CHECKS_STYLE = `<style id="rv2-checks">
[data-ck-hit]{cursor:pointer}
.box[role=checkbox]{position:relative}
.box[role=checkbox]:focus-visible{outline:2px solid #287F86;outline-offset:2px}
.box.on{background:#287F86;border-color:#287F86;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.box.on::after{content:"";position:absolute;left:30%;top:8%;width:28%;height:55%;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}
.ck-toast{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:50;max-width:90vw;background:#12303d;color:#fff;font:14px/1.6 system-ui,sans-serif;padding:8px 14px;border-radius:8px}
@media print{[data-ck-hit]{cursor:auto}.ck-toast{display:none}}
</style>`;
export function withChecks(html: string): string {
  if (!/class="box/.test(html)) return html;
  const tag = '<script src="/report-v2-checks.js"></script>';
  const i = html.lastIndexOf('<script>');
  const withStyle = html.includes('</head>') ? html.replace('</head>', CHECKS_STYLE + '</head>') : CHECKS_STYLE + html;
  const j = withStyle.lastIndexOf('<script>');
  return i >= 0 && j >= 0 ? withStyle.slice(0, j) + tag + withStyle.slice(j) : withStyle.replace('</body>', tag + '</body>');
}
