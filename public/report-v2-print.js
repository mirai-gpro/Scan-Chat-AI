// V2 報告書の操作帯 (src/lib/report-v2/save-bar.ts) の動き。患者データにも API にも触れない。
(function () {
  var bar = document.querySelector('[data-save-go]');
  var box = document.querySelector('[data-save-steps]');
  function plat() {
    var ua = navigator.userAgent, h = ((navigator.userAgentData || {}).platform || '').toLowerCase();
    if (h === 'android' || /Android/.test(ua)) return 'android';
    if (h === 'ios' || /iPhone|iPad|iPod/.test(ua)) return 'iphone';
    if (/Mac/.test(ua) && navigator.maxTouchPoints > 0) return 'iphone'; // iPadOS は Mac を名乗る
    if (h === 'macos' || /Mac/.test(ua)) return 'mac';
    if (h === 'windows' || /Windows/.test(ua)) return 'windows';
    return null;
  }
  var p = plat();
  var guide = p && box ? box.querySelector('[data-save-guide="' + p + '"]') : null;
  // 端末を判定できない回も、タッチ端末でなければ PC として印刷ダイアログを開く (押しても何も起きないボタンにしない)。
  var desktop = guide ? guide.getAttribute('data-kind') === 'desktop'
    : !(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  if (box && guide) {
    // 端末が分かったら、その端末の手順だけ。PC はボタンが印刷ダイアログを開くので、その行は出さない。
    box.querySelectorAll('[data-save-guide]').forEach(function (s) { s.hidden = s !== guide; });
    if (desktop) guide.querySelectorAll('[data-opens-dialog]').forEach(function (li) { li.hidden = true; });
    box.hidden = true; // ボタンを押すまで畳む (判定できない回は 4 端末とも見えたまま)
  }
  // 改ページの調整 (紙面側のスクリプト) と、保存済みのチェック状態の読み込み (report-v2-checks.js) が
  // 終わってから印刷する (PDF に最新のチェック状態を載せる)。
  function printWhenReady(n) {
    if ((window.__reportReady && window.__checksReady !== false) || n <= 0) window.print();
    else setTimeout(function () { printWhenReady(n - 1); }, 200);
  }
  if (bar) bar.addEventListener('click', function () {
    if (box && guide) box.hidden = false;
    if (desktop) printWhenReady(25);
    else if (box) box.scrollIntoView({ block: 'nearest' });
  });
  if (new URL(window.location.href).searchParams.get('autoprint') === '1') {
    window.addEventListener('load', function () { printWhenReady(25); }, { once: true });
  }
})();
