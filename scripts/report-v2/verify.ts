/**
 * `npm run verify:report-v2` — V2 経路の検証 (合成データのみ・外部送信なし・サーバ不要)。
 *
 * 実患者データは使わない。ZIP と同じ構成の合成スナップショットを一時ディレクトリに作って通す。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeSyntheticSnapshot, SYN_UID } from './synthetic';
import { DirSource } from '../../src/lib/report-v2/dir-source';
import { buildInventory } from '../../src/lib/report-v2/inventory';
import { selectData } from '../../src/lib/report-v2/selection';
import { buildEvidenceBundle, parseReferences } from '../../src/lib/report-v2/evidence';
import { templateTextPlan } from '../../src/lib/report-v2/compose';
import { checkText, validatePlan } from '../../src/lib/report-v2/validate';
import { llmTextPlan, LlmNotAllowedError, buildLlmInput, type LlmTransport } from '../../src/lib/report-v2/llm';
import { runReportV2 } from '../../src/lib/report-v2/pipeline';
import { prefixesFor, isSafeRelativeKey } from '../../src/lib/report-v2/source';
import type { CurrentFormat } from '../../src/lib/report-v2/selection';

let pass = 0; const fails: string[] = [];
const ok = (cond: unknown, name: string) => { if (cond) pass++; else fails.push(name); };

const PINS: Partial<Record<CurrentFormat, string>> = {
  HealthCheckupData: '2025_12_25', HealthAgeData: '2025_12_25', Other: '2026_09_02',
  GeneticTestResultData: '2026_10_05', LifestyleQuestionnaireData: '2026_10_05',
};

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'rv2-verify-'));
  try {
    const root = writeSyntheticSnapshot(tmp);
    const src = new DirSource(root);
    const inv = await buildInventory(src);

    // ① 全件台帳
    ok(inv.files.length === 26, `① 全 26 本を台帳化 (実際 ${inv.files.length})`);
    ok(inv.files.filter((f) => f.entry.side === 'output').length === 8, '① 受領 8 本');
    ok(inv.files.filter((f) => f.entry.side === 'input').length === 18, '① 納品 17 本 + 別 UID 1 本');
    ok(new Set(inv.files.map((f) => f.entry.sha256)).size >= 20 && inv.files.every((f) => /^[0-9a-f]{64}$/.test(f.entry.sha256)), '① SHA-256 を全件に付与');
    const gen = inv.files.find((f) => f.entry.kind === 'GeneticTestResultData')!.entry;
    ok(gen.folderDate === '2026_10_05' && gen.internalTestDate === '2023-05-11', '① 遺伝子: フォルダ日と内部検査日を別に保持');
    const life = inv.files.find((f) => f.entry.kind === 'LifestyleQuestionnaireData')!.entry;
    ok(life.internalTestDate === '2026-09-30', '① 問診: 回答日を保持');

    // ② 世代 (再現モード)
    const sel = selectData(inv, { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS });
    ok(sel.generations.map((g) => g.date).join() === '2026_10_05,2026_11_29', '② 受領 2 世代を認識');
    ok(sel.generation === '2026_11_29', '② 再現モードは 11/29 を採用');
    ok(sel.manifest.length === inv.files.length, '② manifest は全ファイルを 1 行ずつ持つ');
    ok(sel.manifest.filter((m) => m.receivedGeneration === '2026_10_05').every((m) => m.selectedRole === 'excluded' && /別の受領世代/.test(m.excludedReason ?? '')), '② 10/05 世代は混用せず理由つきで除外');
    const b = buildEvidenceBundle(inv, sel, { uid: SYN_UID, mode: 'reproduce', synthetic: true });
    ok(b.elithSections.find((s) => s.key === 'abstract')?.text.includes('2026_11_29'), '② 本文は選定世代のもの');
    ok(b.elithSections.every((s) => !s.text.includes('2026_10_05 世代')), '② 旧世代の本文が混ざらない');

    // ③ 通常モード
    const seln = selectData(inv, { uid: SYN_UID, mode: 'normal' });
    ok(seln.generation === '2026_11_29', '③ 通常モード: 揃った最新世代');
    ok(seln.flags.some((f) => f.code === 'input_link_unproven'), '③ 通常モード: 対応未証明を要確認にする');
    ok(seln.flags.some((f) => f.code === 'multiple_generations'), '③ 通常モード: 複数世代を明示');
    ok(seln.current.GeneticTestResultData?.entry.folderDate === '2026_10_05', '③ 通常モード: 世代日以前の最新を候補');

    // ④ 別 UID
    ok(sel.flags.some((f) => f.code === 'client_id_mismatch'), '④ 別 UID を検出');
    ok(!b.facts.some((f) => f.sourceKey.includes('0000000000bb')), '④ 別 UID の値は事実に入らない');
    ok(!b.facts.some((f) => f.value === 9.9), '④ 別 UID の値 (9.9) が紙面候補に無い');

    // ⑤ 重複値
    const g = b.facts.filter((f) => f.domain === 'genetic');
    ok(!g.some((f) => f.name === '大腸がん'), '⑤ 遺伝子の同名別値はどちらも採らない');
    ok(g.length === 5 && g.some((f) => f.name === '口腔がん'), '⑤ 他の遺伝子項目は止めない');
    ok(b.flags.some((f) => f.code === 'genetic_duplicate_conflict' && f.scope === 'genetic:大腸がん'), '⑤ 局所保留として記録');

    // ⑥ AI 予測は入力どおり
    const ai = b.facts.filter((f) => f.domain === 'ai_prediction');
    ok(ai.length === 6 && ai.find((f) => f.name === '脂質異常症')?.value === 15.9, '⑥ AI 予測は選定ファイルの値そのまま');
    ok(ai.every((f) => f.testDate === '2026-09-02'), '⑥ AI 予測の検査日は内部 test_date');

    // ⑦ 推移
    const ua = b.trends.find((t) => t.kind === 'BloodTestData' && t.name === '尿酸');
    ok(ua && ua.points.map((p) => p.date).join() === '2024-12-22,2025-02-09,2025-05-22,2025-09-11', '⑦ 血液の尿酸 4 回 (年つき・昇順)');
    ok(!b.trends.some((t) => t.points.some((p) => p.date === '2025-12-25') && t.kind === 'BloodTestData'), '⑦ 健診の値を血液系列に混ぜない');

    // ⑧ 検証ゲート
    const facts = new Map(b.facts.map((f) => [f.factId, f]));
    const hc = b.facts.find((f) => f.name === '空腹時血糖' && f.testDate === '2025-12-25')!;
    const T = (text: string, ids = [hc.factId]) => checkText({ text, evidenceIds: ids, origin: 'llm_rephrase', medicalReviewRequired: true }, facts);
    ok(T(`空腹時血糖は${hc.value}mg/dLでした`).ok, '⑧ 根拠どおりの数値は通す');
    ok(!T('空腹時血糖は130mg/dLでした').ok, '⑧ 根拠に無い数値は落とす');
    ok(!T('食事は1200kcal以下に制限しましょう').ok, '⑧ 栄養制限の創作数値は落とす');
    ok(T('HbA1cの確認を相談しましょう').ok, '⑧ HbA1c の 1 は数値扱いしない');
    ok(!T('糖尿病と診断されます').ok, '⑧ 診断の断定は落とす');
    ok(!T('今すぐ受診してください').ok, '⑧ 受診時期の独断指定は落とす');
    ok(!T('<b>強調</b>').ok, '⑧ マークアップは落とす');
    ok(!T('根拠なし', []).ok && !T('存在しない根拠', ['zz-999']).ok, '⑧ 根拠 ID 無し/不明は落とす');

    // ⑨ LLM
    const llmInput = JSON.stringify(buildLlmInput(b));
    ok(!llmInput.includes(SYN_UID) && !llmInput.includes('date/'), '⑨ LLM 入力に UID・パスを含めない');
    const stub = (body: unknown): LlmTransport => ({ model: 'stub', generate: async () => JSON.stringify(body) });
    const plan = await llmTextPlan(b, stub({
      strengths: [{ text: '野菜をよく食べています', evidence_ids: [b.facts.find((f) => f.domain === 'lifestyle' && /野菜/.test(f.name))!.factId], medical_review_required: false }],
      needs_attention: [
        { text: `空腹時血糖が${hc.value}mg/dLです`, evidence_ids: [hc.factId], medical_review_required: false },
        { text: '空腹時血糖が250mg/dLです', evidence_ids: [hc.factId], medical_review_required: false },
      ],
      actions: [{ theme: 'diet', title: { text: '食事を整える', evidence_ids: [hc.factId], medical_review_required: false }, rationale: { text: '主食・主菜・副菜を揃える', evidence_ids: [hc.factId], medical_review_required: false }, tracking_label: '食事' }],
    }));
    ok(plan.strengths[0]?.origin === 'llm_rephrase' && plan.strengths[0].medicalReviewRequired, '⑨ LLM 文は llm_rephrase・医学確認必須');
    const v = validatePlan(plan, b);
    ok(v.plan.needsAttention.length === 1 && v.dropped.some((d) => d.text.includes('250')), '⑨ LLM が作った数値は落ち、正しい文は残る');
    let rejected = false;
    try { await llmTextPlan({ ...b, synthetic: false }, stub({})); } catch (e) { rejected = e instanceof LlmNotAllowedError; }
    ok(rejected, '⑨ 実患者データは LLM に送らない (未承認)');
    const fail = (err: Error): LlmTransport => ({ model: 'stub', generate: async () => { throw err; } });
    const r429 = await runReportV2(src, { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS, displayName: 'テスト', synthetic: true, text: fail(new Error('429 rate limited')) });
    ok(r429.document.text.generator.startsWith('template') && r429.bundle.flags.some((f) => f.code === 'llm_failed_fallback_template'), '⑨ 429 等の失敗は固定文へ落として監査に残す');
    const rBad = await runReportV2(src, { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS, displayName: 'テスト', synthetic: true, text: { model: 'stub', generate: async () => 'not json' } });
    ok(rBad.llmError === 'llm_unparsable', '⑨ JSON でない応答は固定文へ');

    // ⑩ 紙面
    const r = await runReportV2(src, { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: PINS, displayName: '<script>alert(1)</script>様', synthetic: true, text: 'template' });
    const html = r.html;
    ok(!html.includes('<script>alert') && html.includes('&lt;script&gt;'), '⑩ 氏名をエスケープ');
    ok(!/様様/.test(html), '⑩ 「様」を二重に付けない');
    const visible = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ');
    for (const w of ['S3', 'JSON', 'Elith', SYN_UID, 'report_text', 'needs_review', 'fact_id']) ok(!visible.includes(w), `⑩ 顧客の紙面に「${w}」を出さない`);
    for (const h of ['今月から始める', '今回の結果のポイント', 'AI疾病予測', '遺伝子検査', '気になる数値', '検査値の推移', 'メニュー例', '行動チェックシート① 食事', '参考資料']) ok(html.includes(h), `⑩ 章「${h}」がある`);
    const order = ['今回の結果のポイント', 'AI疾病予測｜', '遺伝子検査｜', '気になる数値と'].map((h) => html.indexOf(h));
    ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), '⑩ 結果のポイント → AI予測 → 遺伝子 → 数値と行動 の順');
    ok(html.includes('2024/12/22'), '⑩ 推移の日付に年を出す');
    ok(html.includes('href="https://www.mhlw.go.jp/"') && !visible.includes('https://'), '⑩ 参考資料は資料名＋裏リンク');
    ok(html.includes('（試作版・医学的内容確認前）'), '⑩ 未承認はフッタに試作版を明示');
    ok(!/<td><span class="box"><\/span>✓|checked/.test(html), '⑩ チェック欄は空欄 (実施を捏造しない)');
    // AI 予測の棒の数値は事実の値と一致
    const shown = [...html.matchAll(/<span class="bv">([\d.]+)%<\/span>/g)].map((m) => Number(m[1]));
    ok(shown.length === 5 && shown.every((n) => ai.some((f) => f.value === n)), '⑩ AI 予測の表示値は事実と一致 (上位 5)');
    ok(shown.join() === [...shown].sort((x, y) => y - x).join(), '⑩ 並びはコードで降順');

    // ⑪ 材料が無い章は出さない
    const noAi = await runReportV2(src, { uid: SYN_UID, mode: 'reproduce', generation: '2026_11_29', pins: { ...PINS, Other: '1999_01_01' }, displayName: 'テスト', synthetic: true, text: 'template' });
    ok(!noAi.html.includes('AI疾病予測｜') && noAi.html.includes('遺伝子検査｜'), '⑪ AI 予測が無い回はその章だけ出さない');

    // ⑫ 取得範囲
    const pf = prefixesFor(SYN_UID);
    ok(pf.output === `output/user/${SYN_UID}/` && pf.input === `user/${SYN_UID}/`, '⑫ S3 は 2 プレフィックス全体 (日付で絞らない)');
    let bad = false; try { prefixesFor('../x'); } catch { bad = true; }
    ok(bad, '⑫ UUID 以外の uid を拒否');
    ok(!isSafeRelativeKey('../a') && !isSafeRelativeKey('/a') && isSafeRelativeKey('date/2026_11_29/a.json'), '⑫ 相対キーの .. と絶対パスを拒否');
    ok(parseReferences('1. 厚生労働省「A」 https://x.example/a\n2. 文部科学省「B」').map((x) => x.url).join() === 'https://x.example/a,', '⑫ 参考資料 URL は本文にあるものだけ');

    // ⑬ V1 を変えていない
    const V1 = ['src/lib/report-adapter.ts', 'src/lib/report-model.ts', 'src/lib/report-sections.ts', 'src/lib/report-view.ts', 'src/pages/report.astro',
      'src/lib/report-gate.ts', 'src/lib/report-fingerprint.ts', 'src/lib/report-approval.ts', 'src/lib/elith-intake.ts', 'src/lib/elith-report-ingest.ts', 'src/lib/s3.ts'];
    const BASE = process.env.V1_BASE ?? 'origin/claude/awesome-carson-UeyUZ';
    let hasBase = true;
    try { execFileSync('git', ['rev-parse', '--verify', '-q', BASE], { stdio: 'ignore' }); } catch { hasBase = false; }
    if (!hasBase) console.warn(`⚠ ⑬ 基準 ${BASE} が無いため V1 不変の確認を実行できませんでした (合格扱いにしない)`);
    else {
      let v1Clean = true;
      try { execFileSync('git', ['diff', '--quiet', BASE, '--', ...V1]); } catch { v1Clean = false; }
      ok(v1Clean, `⑬ V1 の本体・承認・取込・S3 を ${BASE} から 1 行も変えていない`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  if (fails.length) {
    console.error(`❌ verify:report-v2 — ${fails.length} 件 FAIL / ${pass} PASS`);
    for (const f of fails) console.error('  ✗ ' + f);
    process.exit(1);
  }
  console.log(`✅ verify:report-v2 — ${pass} 件すべて PASS`);
}
main().catch((e) => { console.error(e); process.exit(1); });
