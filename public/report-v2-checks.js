// V2 報告書のチェック欄 (発注者指示 2026-12-09)。画面でだけ押せるようにし、状態は /api/report-v2/checks に残す。
// PDF は同じ画面を印刷して作るので、読み込んだ最新の状態がそのまま載る (印刷は __checksReady を待つ)。
// 報告書の本文・氏名はサーバへ送らない。送るのは欄のキー (位置と見出しから作った短いハッシュ) だけ。
// 改ページの調整 (紙面の FIT) が欄を別のページへ移す前に読むので、配信時にそのスクリプトより前へ差し込む。
(function () {
  var boxes = [].slice.call(document.querySelectorAll('section.page .box'));
  if (!boxes.length) { window.__checksReady = true; return; }
  window.__checksReady = false;
  var API = '/api/report-v2/checks';

  function text(el) { return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
  // cyrb53 (同期の短いハッシュ。暗号用途ではない)
  function hash(s) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
    return ('00000000000000' + n.toString(16)).slice(-14);
  }
  // 欄の見出し = ページの題 + その欄より前にある直近の小見出し (同じページの中)
  function heading(row) {
    var page = row.closest('section.page');
    var h1 = page ? text(page.querySelector('h1')) : '';
    var h2 = '';
    if (page) [].forEach.call(page.querySelectorAll('h2'), function (h) {
      if (h.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) h2 = text(h);
    });
    return h1 + '|' + h2;
  }
  var seen = {}, occ = new Map();
  var items = boxes.map(function (box) {
    var cell = box.closest('td');
    var row, label, col, hit, aria = '';
    if (cell) {
      row = cell.parentElement; label = text(row.firstElementChild); col = cell.cellIndex; hit = cell;
      var table = cell.closest('table'), th = table && table.tHead && table.tHead.rows[0] ? table.tHead.rows[0].cells[col] : null;
      aria = text(th);
    }
    else { row = box.closest('.ck, .card') || box.parentElement; label = text(row.querySelector('h3') || row); col = 0; hit = row; }
    var base = heading(row) + '|' + label;
    // 見出しと文が同じ行 (空欄の行など) は、出てきた順の番号で分ける。同じ行の欄は同じ番号。
    if (!occ.has(row)) { seen[base] = (seen[base] || 0) + 1; occ.set(row, seen[base]); }
    var key = hash(base + '|' + occ.get(row)) + '-' + col;
    return { box: box, hit: hit, key: key, label: (label + ' ' + aria).trim() };
  });
  var state = {};
  items.forEach(function (it) {
    var b = it.box;
    b.setAttribute('role', 'checkbox');
    b.setAttribute('aria-checked', 'false');
    b.setAttribute('tabindex', '0');
    b.setAttribute('data-ck', it.key);
    if (it.label) b.setAttribute('aria-label', it.label);
    it.hit.setAttribute('data-ck-hit', '');
    function toggle(ev) {
      if (ev && ev.target && ev.target.closest && ev.target.closest('a')) return;
      set(it, !state[it.key]);
      schedule();
    }
    it.hit.addEventListener('click', toggle);
    b.addEventListener('keydown', function (ev) { if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); toggle(); } });
  });
  function set(it, on) {
    if (on) state[it.key] = true; else delete state[it.key];
    it.box.classList.toggle('on', !!on);
    it.box.setAttribute('aria-checked', on ? 'true' : 'false');
  }

  var toast = null;
  function say(msg) {
    if (!msg) return;
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'ck-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(say.t);
    say.t = setTimeout(function () { toast.hidden = true; }, 5000);
  }

  var saveable = false, timer = null, dirty = false, notice = null;
  function payload() { return JSON.stringify({ checked: Object.keys(state).sort() }); }
  function save(keepalive) {
    if (!saveable || !dirty) return;
    dirty = false;
    fetch(API, { method: 'POST', credentials: 'same-origin', keepalive: !!keepalive, headers: { 'content-type': 'application/json' }, body: payload() })
      .then(function (r) {
        if (r.ok) return;
        dirty = true;
        return r.json().catch(function () { return {}; }).then(function (j) { if (r.status === 403) { saveable = false; dirty = false; } say(j && j.message || null); });
      })
      .catch(function () { dirty = true; });
  }
  function schedule() {
    if (!saveable) { if (notice) say(notice); return; }
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(function () { save(false); }, 600);
  }
  window.addEventListener('pagehide', function () { clearTimeout(timer); save(true); });
  window.addEventListener('beforeprint', function () { clearTimeout(timer); save(false); });

  fetch(API, { credentials: 'same-origin', headers: { accept: 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return;
      saveable = !!j.saveable;
      notice = j.notice || null;
      var on = {};
      (j.checked || []).forEach(function (k) { on[k] = true; });
      items.forEach(function (it) { set(it, !!on[it.key]); });
    })
    .catch(function () {})
    .then(function () { window.__checksReady = true; });
})();
