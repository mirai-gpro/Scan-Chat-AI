/**
 * 報告書 V2 のチェック欄 (発注者指示 2026-12-09) を実ブラウザで確かめる。
 *   npm run verify:report-v2-checks
 * 合成データの紙面を配信時と同じ形 (`withChecks`) で開き、API はスタブに差し替える。
 *   ① 欄が全部押せる (role=checkbox) / キーが重ならない / 改ページ調整のあとも欄の数が変わらない
 *   ② 押すと保存の POST が飛ぶ (送るのはキーだけ・本文を送らない)
 *   ③ 読み直すと同じ欄にチェックが戻る (改ページの調整が欄を移しても)
 *   ④ 印刷 (PDF) でもチェックの印が出る / 印刷はチェック状態の読み込みを待つ
 *   ⑤ 代理表示・デモ (saveable:false) では POST しない・理由を出す
 *   ⑥ API: 本文・氏名を受けない / 代理表示・共有・デモを止める / 受領はサーバが決める
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { runReportV2 } from '../../src/lib/report-v2/pipeline';
import { buildSyntheticFiles, MemorySource, SYN_UID } from '../../src/lib/report-v2/synthetic-fixture';
import { withChecks } from '../../src/lib/report-v2/checks-inject';
import { stubTransport } from './stub-llm';

const ROOT = process.cwd();
let pass = 0, fail = 0;
const ok = (c: unknown, m: string) => { if (c) { pass++; console.log(`  ✓ ${m}`); } else { fail++; console.log(`  ✗ ${m}`); } };

const PINS = { HealthCheckupData: '2025_12_25', HealthAgeData: '2025_12_25', Other: '2026_09_02', GeneticTestResultData: '2026_10_05', LifestyleQuestionnaireData: '2026_10_05' } as const;
const r = await runReportV2(new MemorySource(buildSyntheticFiles()), { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS as never, displayName: 'テスト', synthetic: true,
  now: () => new Date('2026-12-09T00:00:00Z'), llm: stubTransport('ok') });
if (!r.html) throw new Error('synthetic report did not render');
const served = withChecks(r.html);

console.log('\n⓪ 配信時の差し込み\n');
ok(served.indexOf('/report-v2-checks.js') < served.lastIndexOf('<script>'), 'チェックのスクリプトは改ページ調整のスクリプトより前');
ok(served.includes('id="rv2-checks"'), '画面用の見た目 (チェック印・押せる範囲) を差し込む');
ok(r.html === r.html.replace('rv2-checks', ''), '保存済みの紙面には手を入れない (差し込みは配信時だけ)');
ok(withChecks('<html><body><p>x</p><script>1</script></body></html>') === '<html><body><p>x</p><script>1</script></body></html>', 'チェック欄が無い紙面には何も足さない');

const ORIGIN = 'https://rv2.test';
type Api = { checked: string[]; saveable: boolean; notice?: string | null };
async function open(page: Page, api: Api, posts: string[]) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/report-v2') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: served });
    if (u.pathname === '/api/report-v2/checks') {
      if (route.request().method() === 'POST') { posts.push(route.request().postData() ?? ''); return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); }
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...api }) });
    }
    try { return route.fulfill({ body: readFileSync(join(ROOT, 'public', decodeURIComponent(u.pathname))) }); } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto(`${ORIGIN}/report-v2`);
  await page.waitForFunction(() => (window as any).__reportReady && (window as any).__checksReady, null, { timeout: 30000 });
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' }).catch(() => chromium.launch());
try {
  console.log('\n① 欄が押せる・キーが重ならない\n');
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  const posts: string[] = [];
  await open(page, { checked: [], saveable: true }, posts);
  const info = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('section.page .box')];
    return { n: boxes.length, roles: boxes.filter((b) => b.getAttribute('role') === 'checkbox').length,
      inTable: document.querySelectorAll('table.check .box').length,
      uniq: new Set(boxes.map((b) => b.getAttribute('data-ck'))).size };
  });
  const srcBoxes = (r.html.match(/class="box/g) ?? []).length;
  ok(info.n === srcBoxes && info.n > 0, `欄の数は紙面と同じ (${info.n} / ${srcBoxes})`);
  ok(info.roles === info.n, 'すべての欄が checkbox として押せる');
  ok(info.uniq === info.n, `欄のキーが重ならない (${info.uniq} / ${info.n})`);
  ok(info.inTable >= 7 * 6, `チェックシートの表の欄がある (${info.inTable})`);

  console.log('\n② 押すと保存する\n');
  const targets = page.locator('table.check td:has(.box)');
  await targets.nth(0).click();
  await targets.nth(9).click();
  await page.locator('.checks .ck').first().click().catch(() => undefined);
  await page.waitForTimeout(900);
  const last = posts.at(-1) ?? '';
  const sent = (JSON.parse(last || '{}').checked ?? []) as string[];
  ok(posts.length >= 1, `保存の POST が飛ぶ (${posts.length} 回)`);
  ok(sent.length >= 2 && sent.every((k) => /^[0-9a-f]{14}-\d{1,2}$/.test(k)), `送るのは欄のキーだけ (${sent.length} 件)`);
  ok(!/[ぁ-んァ-ン一-龠]/.test(last), '本文・氏名を送らない (日本語が 1 文字も入っていない)');
  const keys = await page.evaluate(() => {
    // スクリプトはキーを外に出さないので、押した印の数で重なりを見る: 1 か所押して印が 1 つだけ付くこと
    return document.querySelectorAll('.box.on').length;
  });
  ok(keys === sent.length, `押した数だけ印が付く (${keys})`);
  const onIdx = await page.evaluate(() => [...document.querySelectorAll('section.page .box')].map((b, i) => (b.classList.contains('on') ? i : -1)).filter((i) => i >= 0));

  console.log('\n③ 読み直すと戻る\n');
  const page2 = await ctx.newPage();
  await open(page2, { checked: sent, saveable: true }, []);
  const onIdx2 = await page2.evaluate(() => [...document.querySelectorAll('section.page .box')].map((b, i) => (b.classList.contains('on') ? i : -1)).filter((i) => i >= 0));
  ok(JSON.stringify(onIdx2) === JSON.stringify(onIdx), `同じ欄にチェックが戻る (${onIdx2.join(',')})`);
  // 改ページ調整の前後でキーが同じか: 狭い画面で開く (調整の分け方が変わっても戻る)
  const ctxN = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page3 = await ctxN.newPage();
  await open(page3, { checked: sent, saveable: true }, []);
  const onIdx3 = await page3.evaluate(() => [...document.querySelectorAll('section.page .box')].map((b, i) => (b.classList.contains('on') ? i : -1)).filter((i) => i >= 0));
  ok(onIdx3.length === onIdx.length, `別の端末幅でも同じ数のチェックが戻る (${onIdx3.length})`);
  const keysWide = await page2.evaluate(() => [...document.querySelectorAll('section.page .box')].map((b) => b.getAttribute('data-ck')).sort().join());
  const keysNarrow = await page3.evaluate(() => [...document.querySelectorAll('section.page .box')].map((b) => b.getAttribute('data-ck')).sort().join());
  ok(keysWide === keysNarrow, '画面幅で改ページの調整が変わっても、欄のキーは同じ');

  if (process.env.SHOT_DIR) {
    const sheet = page2.locator('section.page:has(table.check)').first();
    await sheet.screenshot({ path: join(process.env.SHOT_DIR, 'checks-screen.png') });
  }
  console.log('\n④ 印刷 (PDF)\n');
  await page2.emulateMedia({ media: 'print' });
  const bg = await page2.evaluate(() => getComputedStyle(document.querySelector('.box.on')!).backgroundColor);
  ok(bg === 'rgb(40, 127, 134)', `印刷でもチェックの印が出る (${bg})`);
  const pdf = await page2.pdf({ format: 'A4', printBackground: false });
  if (process.env.SHOT_DIR) (await import('node:fs')).writeFileSync(join(process.env.SHOT_DIR, 'checks-print.pdf'), pdf);
  ok(pdf.length > 10000, '印刷 (背景のグラフィックなし) でも PDF が作れる');
  const printJs = readFileSync(join(ROOT, 'public/report-v2-print.js'), 'utf8');
  ok(/__checksReady !== false/.test(printJs), '印刷はチェック状態の読み込みを待つ');

  console.log('\n⑤ 保存できない表示\n');
  const page4 = await ctx.newPage();
  const posts4: string[] = [];
  await open(page4, { checked: [], saveable: false, notice: '代理表示中のため、チェックは保存されません。' }, posts4);
  await page4.locator('table.check td:has(.box)').first().click();
  await page4.waitForTimeout(900);
  ok(posts4.length === 0, '保存できない表示では POST しない');
  ok((await page4.locator('.ck-toast').textContent()) === '代理表示中のため、チェックは保存されません。', '理由を画面に出す');
  ok((await page4.locator('.box.on').count()) === 1, '画面の中ではチェックできる (その場の PDF に載る)');
} finally {
  await browser.close();
}

console.log('\n⑥ API\n');
{
  const api = readFileSync(join(ROOT, 'src/pages/api/report-v2/checks.ts'), 'utf8');
  const post = api.slice(api.indexOf('export const POST'), api.indexOf('export const GET'));
  const order = ['denyReadOnlyWrite(viewer)', 'denyForShare(viewer)', 'denyAnonymous(viewer)', 'denyDemoWrite(', 'getServerSupabase(', '.upsert('];
  const pos = order.map((s) => post.indexOf(s));
  ok(pos.every((p, i) => p > 0 && (i === 0 || p > pos[i - 1])), '保存は 代理表示 → 共有 → 未サインイン → デモ の番人を通ってから');
  ok(/viewer\.writeTargetUid/.test(post) && !/body\?\.(uid|diagnosticUserId)/.test(post), '保存先の人は body でなくサーバが決める');
  ok(/latestReceiptKey\(db, uid\)/.test(post), '受領はサーバが決める (最新の受領)');
  ok(/CHECK_KEY\.test/.test(post) && /MAX_CHECKS/.test(post), 'キーの形と件数を検査する');
  ok(/application\\\/json/.test(post), 'JSON 以外は受けない');
  const mig = readFileSync(join(ROOT, 'supabase/migrations/20261209000010_report_v2_checks.sql'), 'utf8');
  ok(/revoke all on diagnosis\.report_v2_checks from anon, authenticated/.test(mig) && /enable row level security/.test(mig), '表は公開用キーから読めない');
}

console.log(`\n${fail ? '❌' : '✅'} verify:report-v2-checks — ${pass} / ${pass + fail}`);
process.exit(fail ? 1 : 0);
