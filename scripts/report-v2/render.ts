/**
 * V2 の試作 PDF を出す (開発・管理者の隔離環境専用)。
 *
 *   npm run report-v2:render -- --snapshot <dir|zip> --uid <uuid> --out <dir> [--mode reproduce|normal]
 *     [--generation 2026_11_29] [--pin HealthCheckupData=2025_12_25 ...] [--name "表示名"] [--synthetic]
 *     (--stub-llm [mode] | --gemini-model <model>)
 *
 * - **出力先はリポジトリの外に限る** (実患者の紙面・台帳を誤ってコミットしないため)。
 * - **文章は LLM だけが書く。固定文では組まない。** LLM を指定しない・失敗した回は紙面を出さず、
 *   generation.json に状態と理由を残す (`generation_failed`)。
 *   - `--stub-llm` … 試験用スタブ (紙面に「検証用スタブ原稿」の帯が出る)
 *   - `--gemini-model` … 実 LLM。キーは環境変数 `GEMINI_API_KEY` (Vercel のサーバ側でだけ持つ。
 *     ローカル端末には置かない方針なので、通常この CLI からは使えない)。
 *     **実患者データは送らない** (`--synthetic` 以外は llm.ts/generate.ts が拒否する)。
 * - 出力: report.html / report.pdf / manuscript.json / generation.json / inventory.json / manifest.json / flags.json / summary.json
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { DirSource } from '../../src/lib/report-v2/dir-source';
import { runReportV2 } from '../../src/lib/report-v2/pipeline';
import { geminiTransport, type LlmTransport, type LlmCallRecord } from '../../src/lib/report-v2/llm';
import { stubImageClient, stubTransport, type StubMode } from './stub-llm';
import type { CurrentFormat } from '../../src/lib/report-v2/selection';

const REPO = resolve(process.cwd());
const args = process.argv.slice(2);
const get = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const all = (k: string) => args.flatMap((a, i) => (a === `--${k}` ? [args[i + 1]] : []));

async function main() {
  const snap = get('snapshot'); const uid = get('uid'); const out = get('out');
  if (!snap || !uid || !out) throw new Error('--snapshot --uid --out are required');
  const outAbs = resolve(out);
  if (outAbs === REPO || outAbs.startsWith(REPO + sep)) throw new Error('--out はリポジトリの外を指定してください');
  let root = resolve(snap);
  if (root.endsWith('.zip')) {
    const tmp = mkdtempSync(join(tmpdir(), 'rv2-snap-'));
    execFileSync('unzip', ['-q', root, '-d', tmp]);
    root = tmp;
  }
  const pins: Partial<Record<CurrentFormat, string>> = {};
  for (const p of all('pin')) { const [k, v] = p.split('='); pins[k as CurrentFormat] = v; }
  const logo = (f: string) => `data:image/png;base64,${readFileSync(join(REPO, 'public', f)).toString('base64')}`;
  const photosDir = get('photos');
  const photo = (n: string) => (photosDir && existsSync(join(photosDir, n)) ? `data:image/jpeg;base64,${readFileSync(join(photosDir, n)).toString('base64')}` : undefined);

  let llm: LlmTransport | null = null;
  const calls: LlmCallRecord[] = []; // 計測のみ (呼び出しごとのトークン数・時間。本文は持たない)
  const si = args.indexOf('--stub-llm');
  if (si >= 0) llm = stubTransport((args[si + 1] && !args[si + 1].startsWith('--') ? args[si + 1] : 'ok') as StubMode);
  else if (get('gemini-model')) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw new Error('GEMINI_API_KEY がありません (キーは Vercel のサーバ側でだけ持つ方針)');
    llm = await geminiTransport(key, get('gemini-model')!, (c) => calls.push(c));
  }

  const t0 = Date.now();
  const r = await runReportV2(new DirSource(root), {
    uid, mode: (get('mode') as 'reproduce' | 'normal') ?? 'normal', generation: get('generation'), pins,
    displayName: get('name') ?? '（お名前）', synthetic: args.includes('--synthetic'), llm,
    ...(args.includes('--stub-visuals') ? { visuals: { imageClient: stubImageClient() } } : {}),
    assets: { wellfortLogo: logo('wellfort_logo.png'), welltectLogo: logo('welltect_logo.png'),
      photos: { diet: photo('diet.jpg'), exercise: photo('exercise.jpg'), sleep: photo('sleep.jpg'), alcohol: photo('alcohol.jpg'), checkup: photo('checkup.jpg'), food: photo('food.jpg') } },
  });
  mkdirSync(outAbs, { recursive: true, mode: 0o700 });
  const sum = (k: 'promptTokens' | 'outputTokens' | 'thoughtsTokens' | 'totalTokens') => calls.reduce((a, c) => a + (c[k] ?? 0), 0);
  const usage = { calls, tokens: { prompt: sum('promptTokens'), output: sum('outputTokens'), thoughts: sum('thoughtsTokens'), total: sum('totalTokens') } };
  writeFileSync(join(outAbs, 'generation.json'), JSON.stringify({ ...r.generation, usage, timings: { ...r.timings, total_ms: Date.now() - t0 } }, null, 2), { mode: 0o600 });
  if (!r.html || !r.document) {
    console.error(JSON.stringify({ status: r.generation.status, error: r.generation.error ?? null }, null, 2));
    console.error('紙面は作りませんでした (固定文で代わりに組むことはしません)。');
    process.exit(2);
  }
  writeFileSync(join(outAbs, 'manuscript.json'), JSON.stringify(r.document.manuscript, null, 2), { mode: 0o600 });
  writeFileSync(join(outAbs, 'report.html'), r.html, { mode: 0o600 });
  writeFileSync(join(outAbs, 'inventory.json'), JSON.stringify(r.bundle.inventory, null, 2), { mode: 0o600 });
  writeFileSync(join(outAbs, 'manifest.json'), JSON.stringify(r.bundle.manifest, null, 2), { mode: 0o600 });
  writeFileSync(join(outAbs, 'flags.json'), JSON.stringify({ flags: r.document.audit.reviewFlags, unresolved: r.generation.unresolved }, null, 2), { mode: 0o600 });

  const { chromium } = await import('playwright');
  const t1 = Date.now();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' }).catch(() => chromium.launch());
  const page = await browser.newPage();
  // setContent では相対 URL (/fonts/report-v2/…) が解決されないので、擬似オリジンで HTML と public/ を返す。
  // 外部 CDN には一切出ない (書体はリポジトリの public/fonts/report-v2/ から)。
  const ORIGIN = 'http://report.local';
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== ORIGIN) return route.abort();
    if (u.pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: r.html! });
    const f = join(REPO, 'public', decodeURIComponent(u.pathname));
    if (!f.startsWith(join(REPO, 'public') + sep) || !existsSync(f)) return route.fulfill({ status: 404, body: '' });
    const ct = f.endsWith('.woff2') ? 'font/woff2' : f.endsWith('.png') ? 'image/png' : f.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream';
    return route.fulfill({ contentType: ct, body: readFileSync(f) });
  });
  await page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => (window as unknown as { __reportReady?: boolean }).__reportReady === true, null, { timeout: 60_000 });
  const fonts = await page.evaluate(() => document.documentElement.getAttribute('data-fonts'));
  if (fonts !== 'ready') throw new Error(`日本語書体が読み込めていません (data-fonts=${fonts})。PDF は出しません。`);
  await page.pdf({ path: join(outAbs, 'report.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true });
  await browser.close();
  const pdfMs = Date.now() - t1;
  let pages: number | null = null;
  try { pages = Number(execFileSync('pdfinfo', [join(outAbs, 'report.pdf')]).toString().match(/Pages:\s+(\d+)/)?.[1]); } catch { /* poppler 無し */ }
  const summary = {
    source: r.bundle.inventory.length, generation: r.bundle.selectedGeneration, mode: r.bundle.mode,
    roles: r.bundle.manifest.reduce<Record<string, number>>((a, m) => ((a[m.selectedRole] = (a[m.selectedRole] ?? 0) + 1), a), {}),
    facts: r.bundle.facts.length, trends: r.bundle.trends.length, references: r.bundle.references.length,
    flags: r.document.audit.reviewFlags.map((f) => f.code),
    generation: { status: r.generation.status, model: r.generation.model, promptVersion: r.generation.promptVersion,
      rounds: r.generation.rounds.map((x) => `${x.kind}:${x.ok ? 'ok' : x.error ?? x.issues.length}`), unresolved: r.generation.unresolved.length }, usage, pdfPages: pages, timings: { ...r.timings, pdf_ms: pdfMs, total_ms: Date.now() - t0 },
  };
  writeFileSync(join(outAbs, 'summary.json'), JSON.stringify(summary, null, 2), { mode: 0o600 });
  console.log(JSON.stringify(summary, null, 2));
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
