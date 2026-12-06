/**
 * 採用データの選定 (Stage B) と `selection_manifest` (Stage C)。
 *
 * **取得 (全件) と選定は別の処理。** ここに来る台帳は全件で、選定は使う/使わないの
 * 判定と理由を 1 行ずつ残すだけ (どのファイルも黙って消さない)。
 *
 * 2 つのモード:
 *   - reproduce … 受領世代と納品データを **呼び出し側が明示的に固定**する (見本再現テスト用)
 *   - normal    … 揃った受領世代のうち最新を本文に使い、納品データは「その世代日以前で最新」を候補にする。
 *                 **受領世代と納品データの生成時の対応はこの関数だけでは証明できない** ので
 *                 `input_link_unproven` を立てて報告書全体を要確認にする (勝手に正本扱いしない)。
 */
import type { Inventory, LoadedFile } from './inventory';
import type { ReviewFlag, SelectionManifestRow, SelectionRole } from './types';

export type CurrentFormat =
  | 'HealthCheckupData' | 'HealthAgeData' | 'Other' | 'GeneticTestResultData'
  | 'LifestyleQuestionnaireData' | 'CancerRiskAssessmentData';

const CURRENT_ROLE: Record<CurrentFormat, SelectionRole> = {
  HealthCheckupData: 'current_checkup',
  HealthAgeData: 'current_health_age',
  Other: 'current_ai_prediction',
  GeneticTestResultData: 'current_genetic',
  LifestyleQuestionnaireData: 'current_lifestyle',
  CancerRiskAssessmentData: 'current_cancer_risk',
};
/** 過去分を時系列に使ってよい種別 (同一検査系の数値)。 */
const HISTORY_FORMATS = new Set(['HealthCheckupData', 'BloodTestData', 'Other', 'CancerRiskAssessmentData', 'HealthAgeData']);

/** Production Other JSON carries AI forecasts as kind=additional_items.
 * Older synthetic fixtures used kind=ai_prediction. Check the actual payload,
 * never classify an arbitrary Other file as a forecast.
 */
export function hasAiForecastPayload(file: LoadedFile): boolean {
  if (file.entry.kind !== 'Other') return false;
  if (!['ai_prediction', 'additional_items'].includes(file.entry.innerKind ?? '')) return false;
  const root = file.json;
  if (!root || typeof root !== 'object' || Array.isArray(root)) return false;
  const data = (root as {data?: unknown}).data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const items = (data as {items?: unknown}).items;
  return Array.isArray(items) && items.some(item =>
    !!item && typeof item === 'object' && !Array.isArray(item) &&
    typeof (item as Record<string,unknown>)['項目名'] === 'string' &&
    (item as Record<string,unknown>)['10年発症率'] != null);
}


export interface SelectOptions {
  uid: string;
  mode: 'reproduce' | 'normal';
  /** reproduce で必須。受領フォルダ日付 `YYYY_MM_DD`。 */
  generation?: string;
  /** reproduce で使う納品フォルダ日付の固定 (format_id → `YYYY_MM_DD`)。 */
  pins?: Partial<Record<CurrentFormat, string>>;
}

export interface Selection {
  generation: string | null;
  generations: { date: string; files: string[]; complete: boolean }[];
  current: Partial<Record<CurrentFormat, LoadedFile>>;
  receivedFiles: LoadedFile[];
  history: LoadedFile[];
  manifest: SelectionManifestRow[];
  flags: ReviewFlag[];
}

export function selectData(inv: Inventory, opt: SelectOptions): Selection {
  const flags: ReviewFlag[] = [];
  const uid = opt.uid.toLowerCase();
  const outputs = inv.files.filter((f) => f.entry.side === 'output');
  const inputs = inv.files.filter((f) => f.entry.side === 'input');

  // ── 受領世代 ────────────────────────────────
  const byGen = new Map<string, LoadedFile[]>();
  for (const f of outputs) {
    const d = f.entry.folderDate;
    if (!d) continue;
    (byGen.get(d) ?? byGen.set(d, []).get(d)!).push(f);
  }
  const generations = [...byGen.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, fs]) => ({
      date,
      files: fs.map((f) => f.entry.kind),
      complete: fs.length >= 2 && fs.some((f) => f.entry.kind === 'report_text' && f.json),
    }));

  let generation: string | null = null;
  if (opt.mode === 'reproduce') {
    if (!opt.generation || !byGen.has(opt.generation)) {
      flags.push({ code: 'generation_missing', message: '指定の受領世代が台帳にありません', scope: 'report' });
    } else generation = opt.generation;
  } else {
    const done = generations.filter((g) => g.complete);
    generation = done.length ? done[done.length - 1].date : null;
    if (!generation) flags.push({ code: 'no_complete_generation', message: '本文を持つ受領世代がありません', scope: 'report' });
    if (done.length > 1) {
      flags.push({
        code: 'multiple_generations',
        message: `受領世代が ${done.length} 件あります (${done.map((g) => g.date).join(', ')})。最新を本文に使い、他は混用しません`,
        scope: 'report',
      });
    }
  }
  const receivedFiles = generation ? byGen.get(generation) ?? [] : [];

  // ── 納品データ ──────────────────────────────
  const current: Partial<Record<CurrentFormat, LoadedFile>> = {};
  const uidOk = (f: LoadedFile) => !f.entry.clientId || f.entry.clientId.toLowerCase() === uid;
  for (const fmt of Object.keys(CURRENT_ROLE) as CurrentFormat[]) {
    const cands = inputs.filter((f) => f.entry.kind === fmt && f.json && uidOk(f) && (fmt !== 'Other' || hasAiForecastPayload(f)));
    let pick: LoadedFile | undefined;
    if (opt.mode === 'reproduce') {
      const pin = opt.pins?.[fmt];
      if (pin) {
        pick = cands.find((f) => f.entry.folderDate === pin);
        if (!pick) flags.push({ code: 'pin_missing', message: `${fmt} の固定フォルダ ${pin} がありません`, scope: fmt });
      }
    } else if (generation) {
      const upto = cands.filter((f) => (f.entry.folderDate ?? '') <= generation!);
      upto.sort((a, b) => (a.entry.folderDate ?? '').localeCompare(b.entry.folderDate ?? ''));
      pick = upto[upto.length - 1];
    }
    if (pick) current[fmt] = pick;
  }
  if (opt.mode === 'normal' && generation) {
    flags.push({
      code: 'input_link_unproven',
      message: '受領世代と納品データの生成時の対応を診断サイクル記録で確認できていません (要確認)',
      scope: 'report',
    });
  }

  const currentSet = new Set(Object.values(current));
  const history = inputs.filter((f) => !currentSet.has(f) && f.json && uidOk(f) && HISTORY_FORMATS.has(f.entry.kind));
  const historySet = new Set(history);

  // ── manifest: 全ファイルを 1 行ずつ ────────────────
  const manifest: SelectionManifestRow[] = inv.files.map((f) => {
    const e = f.entry;
    const warnings: string[] = [];
    if (e.parseError) warnings.push(`parse_error:${e.parseError}`);
    if (e.clientId && e.clientId.toLowerCase() !== uid) warnings.push('client_id_mismatch');
    if (e.side === 'input' && e.internalTestDate && e.folderDate &&
        e.internalTestDate.replace(/-/g, '_') !== e.folderDate) {
      warnings.push(`folder_date≠test_date (${e.folderDate} / ${e.internalTestDate})`);
    }
    let role: SelectionRole = 'excluded';
    let reason: string | null = null;
    let excluded: string | null = null;
    if (e.side === 'output') {
      if (generation && e.folderDate === generation) {
        role = e.kind === 'report_text' ? 'report_text' : 'received_lab';
        reason = `選定受領世代 ${generation}`;
      } else excluded = e.folderDate ? `別の受領世代 ${e.folderDate} (本文を混用しない)` : 'date フォルダ外';
    } else if (currentSet.has(f)) {
      const fmt = (Object.keys(current) as CurrentFormat[]).find((k) => current[k] === f)!;
      role = CURRENT_ROLE[fmt];
      reason = opt.mode === 'reproduce' ? `見本再現の固定 (${e.folderDate})` : `世代 ${generation} 以前で最新`;
    } else if (historySet.has(f)) {
      role = 'history';
      reason = '過去分 (比較可能な項目のみ時系列に使用)';
    } else {
      excluded = e.parseError ? 'JSON が読めない'
        : e.clientId && e.clientId.toLowerCase() !== uid ? '別 UID'
        : e.kind === 'non_json' ? 'JSON 以外'
        : '今回の採用対象外 (単発の旧回)';
    }
    if (warnings.includes('client_id_mismatch')) {
      flags.push({ code: 'client_id_mismatch', message: `別 UID のファイルを除外: ${e.side}/${e.relativeKey}`, scope: 'source' });
    }
    return {
      sourcePrefix: e.side,
      relativeKey: e.relativeKey,
      sha256: e.sha256,
      internalTestDate: e.internalTestDate,
      receivedGeneration: e.side === 'output' ? e.folderDate : null,
      selectedRole: role,
      selectionReason: reason,
      excludedReason: role === 'excluded' ? excluded : null,
      warnings,
    };
  });

  return { generation, generations, current, receivedFiles, history, manifest, flags };
}
