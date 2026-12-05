/**
 * AI疾病予防報告書 **V2** の型。
 *
 * 【V1 とは別経路】V1 (`report-adapter.ts` / `report-model.ts`) は Elith 原文の逐語表示で、
 * 1 行も変えない。V2 は「根拠を保持したまま一般顧客向けに再編集した A4 縦の報告書」を作る。
 * 正本 = `docs/elith/AI疾病予防報告書V2_設計差分報告_20261205.md`。
 *
 * 【事実はプログラムが決める】数値・単位・検査日・病名・順位・参考資料 URL は
 * `Fact` としてプログラムが確定し、文章 (`EvidenceText`) はそれを `evidenceIds` で参照するだけ。
 * LLM が値を書いても表示には使わない。
 */

/** 取得元。受領 (Elith → 当社) / 納品 (当社 → Elith)。 */
export type SourceSide = 'output' | 'input';

/** 取得した 1 オブジェクト (全件台帳の 1 行)。 */
export interface InventoryEntry {
  side: SourceSide;
  /** プレフィックス (`output/user/<uid>/` 等) からの相対キー。 */
  relativeKey: string;
  size: number;
  sha256: string;
  /** `date/<YYYY_MM_DD>/` のフォルダ日付。**検査日ではない** (生成世代/納品回のラベル)。 */
  folderDate: string | null;
  /** 受領側: `report_text` / `health_checkup` / … 。納品側: format_id。 */
  kind: string;
  /** JSON 内部の `test_date` (納品側)。フォルダ日付とは別に持つ。 */
  internalTestDate: string | null;
  /** JSON 内部の `client_id` (納品側)。 */
  clientId: string | null;
  /** `kind` フィールド (例 `ai_prediction`)。 */
  innerKind: string | null;
  parseError: string | null;
}

export type SelectionRole =
  | 'report_text'        // 選定世代の本文
  | 'received_lab'       // 選定世代の検査値ファイル
  | 'current_checkup'    // 今回の健診
  | 'current_health_age'
  | 'current_ai_prediction'
  | 'current_genetic'
  | 'current_lifestyle'
  | 'current_cancer_risk'
  | 'history'            // 過去分 (時系列のみ)
  | 'excluded';

export interface SelectionManifestRow {
  sourcePrefix: SourceSide;
  relativeKey: string;
  sha256: string;
  internalTestDate: string | null;
  receivedGeneration: string | null;
  selectedRole: SelectionRole;
  selectionReason: string | null;
  excludedReason: string | null;
  warnings: string[];
}

export type DateOrigin =
  | 'internal_test_date'   // JSON 内部の test_date
  | 'received_series_date' // 受領ファイルの {date,value} の date
  | 'answer_date'          // 問診の回答日
  | 'folder_date';         // フォルダ日付しか無い (表示に使うときは警告)

/** プログラムが確定した事実 1 件。 */
export interface Fact {
  factId: string;
  /** 事実の分類。 */
  domain: 'lab' | 'health_age' | 'ai_prediction' | 'genetic' | 'lifestyle' | 'patient';
  name: string;
  value: number | string;
  unit?: string;
  refLow?: number | null;
  refHigh?: number | null;
  /** 検査機関が付けた印 (H/L 等)。アプリは付けない。 */
  flag?: string | null;
  testDate: string | null;
  dateOrigin: DateOrigin;
  sourceSide: SourceSide;
  sourceKey: string;
  sha256: string;
  sourceGeneration: string | null;
  /** 補足 (AI 予測の 5 年率・遺伝子カテゴリ等)。 */
  attrs?: Record<string, string | number | null>;
}

export interface EvidenceText {
  text: string;
  evidenceIds: string[];
  origin: 'verbatim_elith' | 'llm_rephrase' | 'approved_template';
  medicalReviewRequired: boolean;
  reviewReason?: string;
}

export interface Reference { title: string; url: string | null }

export interface ElithSection { key: string; sectionName: string; text: string }

export interface TrendSeries {
  name: string;
  unit: string;
  kind: string; // format_id
  points: { date: string; value: number; factId: string }[];
}

export interface ReviewFlag {
  code: string;
  message: string;
  /** どこを止めたか (局所保留)。 */
  scope: string;
}

/** プログラムだけで組む根拠一覧。LLM には必要最小限だけ渡す。 */
export interface EvidenceBundle {
  uid: string;
  mode: 'reproduce' | 'normal';
  selectedGeneration: string | null;
  facts: Fact[];
  elithSections: ElithSection[];
  elithHealthAge: number | null;
  references: Reference[];
  trends: TrendSeries[];
  inventory: InventoryEntry[];
  manifest: SelectionManifestRow[];
  flags: ReviewFlag[];
  /** 合成データか (LLM 試験を許すのは合成のときだけ)。 */
  synthetic: boolean;
}

export interface ActionItem {
  id: string;
  title: EvidenceText;
  rationale: EvidenceText;
  trackingLabel: string;
  theme: 'diet' | 'exercise' | 'sleep' | 'alcohol' | 'checkup';
}

export interface FindingCard {
  area: string;
  factIds: string[];
  nextAction: EvidenceText;
}

/** 文章生成の結果 (LLM でも固定文でも同じ形)。 */
export interface TextPlan {
  strengths: EvidenceText[];
  needsAttention: EvidenceText[];
  priorityAction: EvidenceText | null;
  actions: ActionItem[];
  findings: FindingCard[];
  dietFocus: EvidenceText[];
  dietGood: EvidenceText[];
  exerciseGood: EvidenceText[];
  exerciseImprove: EvidenceText[];
  sleepKeep: EvidenceText[];
  sleepImprove: EvidenceText[];
  generator: string;
}

export interface ReportV2Document {
  schemaVersion: 'report-v2/0.1';
  uid: string;
  selectedGeneration: string | null;
  selectionManifestHash: string;
  patientDisplay: {
    name: string;
    age: number | null;
    wellnessAge: number | null;
    wellnessAgeTestDate: string | null;
    checkupDate: string | null;
  };
  facts: Fact[];
  text: TextPlan;
  aiPredictions: { name: string; fiveYearFactId: string | null; tenYearFactId: string; relativeRiskFactId: string | null }[];
  aiPredictionDate: string | null;
  geneticRisks: { name: string; ratioFactId: string; category: string | null; incidence: string | null }[];
  geneticTestDate: string | null;
  trends: TrendSeries[];
  lifestyle: { factId: string; question: string; answer: string }[];
  lifestyleDate: string | null;
  references: Reference[];
  audit: { reviewFlags: ReviewFlag[]; droppedTexts: { text: string; reason: string }[] };
  /** 承認前は true (フッタに「試作版・医学的内容確認前」)。 */
  draft: boolean;
}
