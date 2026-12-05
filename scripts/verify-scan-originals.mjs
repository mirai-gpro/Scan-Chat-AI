#!/usr/bin/env node
/**
 * 利用者スキャンの原本保存 (`scan-originals.ts`・2026-12-05 発注者指示「案B」) の検査。
 *
 * **ここは静かに壊れる。** 原本の保存は検査結果の保存の後ろで、失敗しても画面は
 * 「保存しました」のまま進む設計なので (検査結果を巻き込まない)、壊れても目に見えない。
 * `keepScanOriginals()` を S3 / DB をスタブにして実際に動かし、規則を固定する。
 *
 * 鍵は不要。S3 にも Supabase にも接続しない。
 */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const out = 'node_modules/.cache/verify-scan-originals.mjs';
execSync(
  `npx esbuild src/lib/scan-originals.ts --bundle --packages=external --platform=node --format=esm --log-level=error "--define:import.meta.env={}" --outfile=${out}`,
  { stdio: 'inherit' },
);
const m = await import(`../${out}`);

let pass = 0;
const fails = [];
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${label}${extra ? '  — ' + extra : ''}`); }
  else { fails.push(label); console.log(`FAIL  ${label}${extra ? '  — ' + extra : ''}`); }
};
const read = (f) => readFileSync(f, 'utf8');
const sha = (b) => createHash('sha256').update(b).digest('hex');

const UID = '11111111-2222-3333-4444-555555555555';
const ART = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const K = (n, ext = 'jpg') => `scan-accuracy-test/scan-uploads/2026/12/05/0000000${n}-0000-0000-0000-000000000000.${ext}`;

/** test_artifact_files の最小スタブ。insert を記録し、select は記録済みの sha を返す。 */
function stubDb({ failInsert = false, failSelect = false, preset = [] } = {}) {
  const rows = [...preset];
  const sb = {
    rows,
    schema: () => ({
      from: (t) => {
        if (t !== 'test_artifact_files') throw new Error(`unexpected table ${t}`);
        return {
          select: () => ({
            eq: (_k1, v1) => ({
              eq: async (_k2, v2) => (failSelect
                ? { data: null, error: { message: 'boom' } }
                : { data: rows.filter((r) => r.test_artifact_id === v1 && r.file_kind === v2).map((r) => ({ sha256: r.sha256 })), error: null }),
            }),
          }),
          insert: async (row) => {
            if (failInsert) return { error: { message: 'check constraint' } };
            rows.push(row);
            return { error: null };
          },
        };
      },
    }),
  };
  return sb;
}

/** 一時領域のスタブ。キー → バイト列。 */
function stubFetch(map) {
  const calls = [];
  const fn = async (key) => {
    calls.push(key);
    if (!(key in map)) return { ok: false, status: 404, error: 'upload_not_found' };
    return { ok: true, mime: 'image/jpeg', body: map[key] };
  };
  fn.calls = calls;
  return fn;
}

/** 原本バケットのスタブ。置いたキーを記録する。 */
function stubPut({ fail = false } = {}) {
  const puts = [];
  const fn = async (input) => {
    if (fail) throw new Error('AccessDenied');
    puts.push(input);
    return { storageUrl: `s3://orig/raw/${input.key}`, sha256: sha(input.body), sizeBytes: input.body.byteLength, backend: 's3' };
  };
  fn.puts = puts;
  return fn;
}

const P1 = new Uint8Array([1, 2, 3]);
const P2 = new Uint8Array([4, 5, 6, 7]);
const P3 = new Uint8Array([8]);

// ── ① 保存キーの規則 ───────────────────────────────────────────────
console.log('\n① 保存キー (氏名・元ファイル名を入れない)');
{
  const h = sha(P1);
  const k = m.buildScanOriginalKey({ diagnosticUserId: UID, testDate: '2026-02-19', artifactId: ART, index: 0, contentSha256: h, ext: 'jpg' });
  ok(k === `scan_originals/${UID}/2026_02_19/${ART}/001_${h}.jpg`, 'scan_originals/{uid}/{YYYY_MM_DD}/{artifact}/{NNN}_{sha}.{ext}', k ?? 'null');
  ok(m.buildScanOriginalKey({ diagnosticUserId: 'x', testDate: '2026-02-19', artifactId: ART, index: 0, contentSha256: h, ext: 'jpg' }) === null, '弾く: uid が UUID でない');
  ok(m.buildScanOriginalKey({ diagnosticUserId: UID, testDate: '2026/02/19', artifactId: ART, index: 0, contentSha256: h, ext: 'jpg' }) === null, '弾く: 日付の形が違う');
  ok(m.buildScanOriginalKey({ diagnosticUserId: UID, testDate: '2026-02-19', artifactId: ART, index: 0, contentSha256: 'zz', ext: 'jpg' }) === null, '弾く: SHA が 16 進 64 桁でない');
  ok(m.buildScanOriginalKey({ diagnosticUserId: UID, testDate: '2026-02-19', artifactId: ART, index: 0, contentSha256: h, ext: 'json' }) === null, '弾く: 受け入れ形式でない拡張子 (JSON を置かせない)');
  ok(m.buildScanOriginalKey({ diagnosticUserId: UID, testDate: '2026-02-19', artifactId: ART, index: 1000, contentSha256: h, ext: 'jpg' }) === null, '弾く: 3 桁に収まらないページ番号');
  ok(m.scanKeyExt(K(1, 'heic')) === 'heic' && m.scanKeyExt('x.exe') === null, '拡張子の判定 (heic は通す / exe は通さない)');
}

// ── ② キー配列の整え方 ─────────────────────────────────────────────
console.log('\n② 受け取ったキー配列');
{
  const n = m.normalizeScanOriginalKeys([K(1), null, K(1), 5, '', K(2)]);
  ok(JSON.stringify(n) === JSON.stringify([K(1), null, null, null, K(2)]), '文字列以外は null・同じキーの 2 回目は捨てる', JSON.stringify(n));
  ok(m.normalizeScanOriginalKeys('x').length === 0, '配列でなければ空');
  ok(m.normalizeScanOriginalKeys(Array.from({ length: 100 }, (_, i) => `k${i}`)).length === m.MAX_SCAN_ORIGINAL_PAGES, `上限 ${m.MAX_SCAN_ORIGINAL_PAGES} 枚で切る`);
}

// ── ③ 正常系: 紙の順に置いて 1 ページ 1 行 ─────────────────────────
console.log('\n③ 正常系');
{
  const sb = stubDb();
  const fetchBytes = stubFetch({ [K(1)]: P1, [K(2, 'pdf')]: P2, [K(3, 'heic')]: P3 });
  const put = stubPut();
  const r = await m.keepScanOriginals(sb, { artifactId: ART, diagnosticUserId: UID, testDate: '2026-02-19', keys: [K(1), K(2, 'pdf'), K(3, 'heic')] }, { fetchBytes, put });
  ok(r.stored === 3 && r.failed === 0 && r.missing === 0, '3 枚とも保存', m.describeScanOriginals(r));
  ok(sb.rows.length === 3 && sb.rows.every((x) => x.file_kind === 'raw_scan_page' && x.test_artifact_id === ART), '台帳に raw_scan_page で 3 行');
  const keys = put.puts.map((p) => p.key).sort();
  ok(keys[0].includes('/001_') && keys[1].includes('/002_') && keys[2].includes('/003_'), '保存キーの番号が紙の順', keys.map((k) => k.split('/').pop().slice(0, 4)).join(','));
  ok(put.puts.find((p) => p.key.endsWith('.pdf'))?.contentType === 'application/pdf', 'PDF は application/pdf で置く');
  ok(put.puts.find((p) => p.key.endsWith('.heic'))?.contentType === 'image/heic', 'HEIC は image/heic で置く');
  ok(sb.rows.every((x) => /^[0-9a-f]{64}$/.test(x.sha256) && x.size_bytes > 0), 'sha256 と size_bytes は実体から');
}

// ── ④ キーの無いページ・読めないページ ─────────────────────────────
console.log('\n④ 一部だけ残せない回');
{
  const sb = stubDb();
  const r = await m.keepScanOriginals(sb, { artifactId: ART, diagnosticUserId: UID, testDate: '2026-02-19', keys: [K(1), null, K(9)] }, { fetchBytes: stubFetch({ [K(1)]: P1 }), put: stubPut() });
  ok(r.stored === 1 && r.missing === 1 && r.failed === 1, 'S3 へ上がらなかったページは missing・読めないページは failed', m.describeScanOriginals(r));
  ok(r.errors.some((e) => e.startsWith('read_failed')), '理由を返す (キーそのものは入れない)', r.errors.join(' | '));
  ok(!r.errors.join(' ').includes('scan-uploads'), 'エラーにキーを載せない');
}

// ── ⑤ 例外を投げない (検査結果の保存を巻き込まない) ─────────────────
console.log('\n⑤ 失敗しても投げない');
{
  let threw = false;
  let r;
  try {
    r = await m.keepScanOriginals(stubDb(), { artifactId: ART, diagnosticUserId: UID, testDate: '2026-02-19', keys: [K(1), K(2)] }, { fetchBytes: stubFetch({ [K(1)]: P1, [K(2)]: P2 }), put: stubPut({ fail: true }) });
  } catch { threw = true; }
  ok(!threw && r.failed === 2 && r.stored === 0, '原本バケットへ置けなくても例外にしない', r ? m.describeScanOriginals(r) : 'threw');
  const sb = stubDb({ failInsert: true });
  const r2 = await m.keepScanOriginals(sb, { artifactId: ART, diagnosticUserId: UID, testDate: '2026-02-19', keys: [K(1)] }, { fetchBytes: stubFetch({ [K(1)]: P1 }), put: stubPut() });
  ok(r2.failed === 1 && r2.errors.some((e) => e.startsWith('ledger_insert_failed')), '台帳に載らなければ failed (画面に出ないことを黙らせない)', r2.errors.join(' | '));
  const r3 = await m.keepScanOriginals(stubDb({ failSelect: true }), { artifactId: ART, diagnosticUserId: UID, testDate: '2026-02-19', keys: [K(1), null] }, { fetchBytes: stubFetch({ [K(1)]: P1 }), put: stubPut() });
  ok(r3.stored === 0 && r3.failed === 1 && r3.missing === 1, '台帳を引けなければ何も置かない (重複を見分けられないため)', m.describeScanOriginals(r3));
  const r4 = await m.keepScanOriginals(stubDb(), { artifactId: 'nope', diagnosticUserId: UID, testDate: '2026-02-19', keys: [K(1)] }, { fetchBytes: stubFetch({ [K(1)]: P1 }), put: stubPut() });
  ok(r4.stored === 0 && r4.errors.includes('invalid_target'), '付け先が不正なら何もしない');
}

// ── ⑥ 冪等: 同じ中身を同じ検査へ 2 回付けない ─────────────────────
console.log('\n⑥ 再試行で行を増やさない');
{
  const sb = stubDb();
  const deps = { fetchBytes: stubFetch({ [K(1)]: P1, [K(2)]: P2 }), put: stubPut() };
  const input = { artifactId: ART, diagnosticUserId: UID, testDate: '2026-02-19', keys: [K(1), K(2)] };
  await m.keepScanOriginals(sb, input, deps);
  const r = await m.keepScanOriginals(sb, input, deps);
  ok(sb.rows.length === 2 && r.already === 2 && r.stored === 0, '2 回目は already で置かない', m.describeScanOriginals(r));
  const sb2 = stubDb();
  const r2 = await m.keepScanOriginals(sb2, { ...input, keys: [K(1), K(3)] }, { fetchBytes: stubFetch({ [K(1)]: P1, [K(3)]: P1 }), put: stubPut() });
  ok(sb2.rows.length === 1 && r2.stored + r2.already === 2, '同じ中身が 2 枚来ても 1 行', m.describeScanOriginals(r2));
}

// ── ⑦ 締め切り ─────────────────────────────────────────────────────
console.log('\n⑦ 締め切りを過ぎたら手を付けない');
{
  const fetchBytes = stubFetch({ [K(1)]: P1 });
  const r = await m.keepScanOriginals(stubDb(), { artifactId: ART, diagnosticUserId: UID, testDate: '2026-02-19', keys: [K(1)], deadline: 1000 }, { fetchBytes, put: stubPut(), now: () => 2000 });
  ok(r.timedOut === 1 && fetchBytes.calls.length === 0, '締め切り後は読みにも行かない', m.describeScanOriginals(r));
}

// ── ⑧ 結線 (呼び出し元が正しい順序で呼んでいるか) ──────────────────
console.log('\n⑧ 呼び出し元');
{
  const lib = read('src/lib/scan-originals.ts');
  ok(/fetchScanUploadBytes/.test(lib) && !/GetObjectCommand/.test(lib), '読む口は fetchScanUploadBytes だけ (キー検査を二重に書かない)');
  const ticket = read('src/lib/scan-upload-ticket.ts');
  const fsu = ticket.slice(ticket.indexOf('export async function fetchScanUpload('));
  ok(/fetchScanUploadBytes\(key\)/.test(fsu) && !/GetObjectCommand/.test(fsu.slice(0, fsu.indexOf('\n}\n'))),
    'fetchScanUpload も同じ読み出し口を通る (検査は 1 か所)');

  const save = read('src/pages/api/scan/save.ts');
  const iGuard = save.indexOf('denyReadOnlyWrite(');
  const iDemo = save.indexOf('denyDemoWrite(');
  const iSave = save.indexOf('saveScanResult(');
  const iKeep = save.indexOf('await keepScanOriginals(');
  ok(iGuard > 0 && iDemo > iGuard && iSave > iDemo && iKeep > iSave, 'save: 番人 → デモ判定 → 検査結果の保存 → 原本 の順', `${iGuard}<${iDemo}<${iSave}<${iKeep}`);
  ok(/if \(r\.artifactId && originalKeys\.length > 0\)/.test(save), 'save: 保存が確定した検査にだけ付ける (差し戻した回には付けない)');
  ok(/diagnosticUserId: uid,/.test(save.slice(iKeep, iKeep + 300)), 'save: 付け先の uid はサーバが決めた値 (本文から受け取らない)');
  ok(/export const config = \{ maxDuration: 300 \}/.test(save), 'save: 写しのために関数の時間を延ばしている');

  const worker = read('src/pages/api/cron/scan-worker.ts');
  const wKeep = worker.indexOf('await keepScanOriginals(');
  const wDel = worker.indexOf('deleteObjects(job.image_keys)');
  ok(wKeep > 0 && wDel > wKeep, 'worker: 一時領域を消す前に原本を写す', `${wKeep}<${wDel}`);
  ok(/if \(originalsComplete\) await deleteObjects\(job\.image_keys\)/.test(worker), 'worker: 全部写せなかった回は消さない');
  ok(worker.indexOf('finishJob(job.id, saved.artifactId)') < wKeep, 'worker: 原本は検査の完了記録より後 (失敗しても同じ紙を読み直さない)');

  const scan = read('src/pages/scan.astro');
  ok(/originalKeys: lastSubmittedPages\.map\(\(p\) => p\.imageKey \?\? null\)/.test(scan), '画面: 送信したページのキーを紙の順で送る');
  ok(/lastSubmittedPages = \[\.\.\.pages\.all\];\s*\n\s*pages\.clear\(\);/.test(scan), '画面: ページを消す前に控える');
  ok(!scan.includes('画像はサーバに保存されません'), '画面: 「画像はサーバに保存されません」を出していない (事実と違う)');

  const rq = read('src/lib/result-queries.ts');
  ok(/from '\.\/scan-originals-kind'/.test(rq) && !/from '\.\/scan-originals'/.test(rq), '表示: 定数だけの leaf を読む (一時領域の S3 処理を SSR に入れない)');
  ok(/\.eq\('file_kind', SCAN_PAGE_FILE_KIND\)/.test(rq), '表示: raw_scan_page を引く');
  const page = read('src/pages/result/[id].astro');
  ok(/id="scan-originals"/.test(page) && /data\.scanPages\.map/.test(page), '表示: 結果ページにスキャンした用紙の節がある');

  const mig = read('supabase/migrations/20261205000010_scan_page_original_file_kind.sql');
  for (const k of ['scan_md', 'summary_md', 'highlights_md', 'raw_pdf', 'raw_pdf_redacted', 'raw_csv', 'extracted_json', 'elith_report_pdf', 'raw_scan_page']) {
    ok(mig.includes(`'${k}'`), `migration: 許可値 ${k} を残している`);
  }
}

console.log(`\n${pass} / ${pass + fails.length} passed`);
if (fails.length) {
  console.log('\nFAILED:');
  for (const f of fails) console.log(`  - ${f}`);
  process.exit(1);
}
