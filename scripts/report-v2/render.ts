/**
 * V2 の試作 PDF を出す (開発・管理者の隔離環境専用)。
 *
 *   npm run report-v2:render -- --snapshot <dir|zip> --uid <uuid> --out <dir> [--mode reproduce|normal]
 *     [--generation 2026_11_29] [--pin HealthCheckupData=2025_12_25 ...] [--name "表示名"] [--synthetic]
 *
 * - **出力先はリポジトリの外に限る** (実患者の紙面・台帳を誤ってコミットしないため)。
 * - 文章は固定文 (外部送信なし)。LLM 試験は verify 側で合成データだけに行う。
 * - 出力: report.html / report.pdf / inventory.json (生データなし) / manifest.json / flags.json / summary.json
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { DirSource } from '../../src/lib/report-v2/dir-source';
import { runReportV2 } from '../../src/lib/report-v2/pipeline';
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

  const t0 = Date.now();
  const r = await runReportV2(new DirSource(root), {
    uid, mode: (get('mode') as 'reproduce' | 'normal') ?? 'normal', generation: get('generation'), pins,
    displayName: get('name') ?? '（お名前）', synthetic: args.includes('--synthetic'), text: 'template',
    assets: { wellfortLogo: logo('wellfort_logo.png'), welltectLogo: logo('welltect_logo.png'),
      photos: { diet: photo('diet.jpg'), exercise: photo('exercise.jpg'), sleep: photo('sleep.jpg'), alcohol: photo('alcohol.jpg'), checkup: photo('checkup.jpg'), food: photo('food.jpg') } },
  });
  mkdirSync(outAbs, { recursive: true, mode: 0o700 });
  writeFileSync(join(outAbs, 'report.html'), r.html, { mode: 0o600 });
  writeFileSync(join(outAbs, 'inventory.json'), JSON.stringify(r.bundle.inventory, null, 2), { mode: 0o600 });
  writeFileSync(join(outAbs, 'manifest.json'), JSON.stringify(r.bundle.manifest, null, 2), { mode: 0o600 });
  writeFileSync(join(outAbs, 'flags.json'), JSON.stringify({ flags: r.document.audit.reviewFlags, dropped: r.document.audit.droppedTexts }, null, 2), { mode: 0o600 });

  const { chromium } = await import('playwright');
  const t1 = Date.now();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' }).catch(() => chromium.launch());
  const page = await browser.newPage();
  await page.setContent(r.html, { waitUntil: 'load' });
  await page.pdf({ path: join(outAbs, 'report.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true });
  await browser.close();
  const pdfMs = Date.now() - t1;
  let pages: number | null = null;
  try { pages = Number(execFileSync('pdfinfo', [join(outAbs, 'report.pdf')]).toString().match(/Pages:\s+(\d+)/)?.[1]); } catch { /* poppler 無し */ }
  const summary = {
    source: r.bundle.inventory.length, generation: r.bundle.selectedGeneration, mode: r.bundle.mode,
    roles: r.bundle.manifest.reduce<Record<string, number>>((a, m) => ((a[m.selectedRole] = (a[m.selectedRole] ?? 0) + 1), a), {}),
    facts: r.bundle.facts.length, trends: r.bundle.trends.length, references: r.bundle.references.length,
    flags: r.document.audit.reviewFlags.map((f) => f.code), dropped: r.document.audit.droppedTexts.length,
    generator: r.document.text.generator, pdfPages: pages, timings: { ...r.timings, pdf_ms: pdfMs, total_ms: Date.now() - t0 },
  };
  writeFileSync(join(outAbs, 'summary.json'), JSON.stringify(summary, null, 2), { mode: 0o600 });
  console.log(JSON.stringify(summary, null, 2));
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
