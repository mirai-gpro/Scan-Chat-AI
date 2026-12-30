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

/**
 * 顧客に見せる文章 1 つ。**本文 (`text`) は LLM だけが書く。プログラムは 1 文字も書き換えない。**
 * それ以外の欄 (根拠・生成履歴) はプログラムが付ける監査情報で、紙面には出さない。
 */
export interface EvidenceText {
  text: string;
  /** 根拠: `Fact.factId` か Elith 原文の章 (`el:<key>`)。1 つ以上必須。 */
  evidenceIds: string[];
  origin: 'llm';
  model: string;
  promptVersion: string;
  generatedAt: string;
  /** 何回目の生成/再編集で書かれたか (0 = 初回)。 */
  round: number;
  /** LLM の文章は全文が医学的確認の対象 (`medical_reviewer` の承認待ち)。 */
  medicalReviewRequired: true;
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
  /** 受領 JSON の顧客向け原稿 (本文は受領どおり・trim しない)。紙面の全文掲載に使う。 */
  elithSource?: import('./elith-fulltext').ElithSource;
  elithHealthAge: number | null;
  references: Reference[];
  trends: TrendSeries[];
  inventory: InventoryEntry[];
  manifest: SelectionManifestRow[];
  flags: ReviewFlag[];
  /** 合成データか (LLM 試験を許すのは合成のときだけ)。 */
  synthetic: boolean;
}

/** LLM 原稿 (第 1 段の出力・再編集後)。**表示する文章はすべてここから来る。** */
export interface Manuscript {
  actions: { theme: 'diet' | 'exercise' | 'sleep' | 'alcohol' | 'checkup'; title: EvidenceText; description: EvidenceText; tracking: EvidenceText }[];
  /** 表紙「今月から始める 5 つの行動」の下の短い導入 (見本 p1・2026-12-07 追加。古い原稿には無い)。 */
  actionsIntro?: EvidenceText;
  summary: { lead: EvidenceText; strengths: EvidenceText[]; improvements: EvidenceText[]; priority: EvidenceText };
  diet: {
    lead: EvidenceText; focus: EvidenceText[]; good: EvidenceText[];
    staple: EvidenceText; main: EvidenceText; side: EvidenceText;
    weekly: EvidenceText[];
    foodChoices: { category: EvidenceText; text: EvidenceText }[];
    /** 食材の選び方ページの「既にできていること / 改善したいこと」(見本 p8)。 */
    foodKeep: EvidenceText[]; foodTry: EvidenceText[];
    menus: { category: EvidenceText; name: EvidenceText; description: EvidenceText }[];
    fourWeek: EvidenceText[];
    convenience: EvidenceText[];
    /** 4 週間プランの下のチェック項目 (見本 p11)。 */
    fourWeekChecks: EvidenceText[];
  };
  findings: { area: EvidenceText; factIds: string[]; explanation: EvidenceText; nextAction: EvidenceText }[];
  aiPrediction: { commentary: EvidenceText } | null;
  genetic: { commentary: EvidenceText } | null;
  trends: { commentary: EvidenceText[] };
  exercise: { lead: EvidenceText; good: EvidenceText[]; improve: EvidenceText[]; activities: { group: EvidenceText; name: EvidenceText; description: EvidenceText }[] };
  sleep: { lead: EvidenceText; keep: EvidenceText[]; improve: EvidenceText[]; actions: EvidenceText[] };
  alcoholSmoking: { commentary: EvidenceText; actions: EvidenceText[] };
  healthManagement: { records: EvidenceText[]; nutrition: EvidenceText[]; bring: EvidenceText[] };
  checkSheets: { diet: EvidenceText[]; exercise: EvidenceText[]; lifestyle: EvidenceText[] };
  review: { reflection: EvidenceText[]; nextChecks: EvidenceText[]; dateNotes: EvidenceText[] };
}

/** 検証・監査で見つかった問題。**文章は直さず、この一覧を LLM へ返す。** */
export interface ManuscriptIssue {
  path: string;
  code: string;
  message: string;
  source: 'program' | 'llm_audit' | 'llm_quality';
  /** 品質レビューの重さ (major は再編集を頼み、残れば公開不可)。 */
  severity?: 'major' | 'minor';
}

export type GenerationStatus =
  | 'complete_pending_approval' // 検証・監査とも未解決なし。管理者・医学的確認待ち
  | 'needs_review'              // 原稿はあるが未解決の問題が残る。公開不可
  | 'generation_failed';        // 原稿が作れなかった (LLM 不応答・不許可・構造不足)。紙面なし

export interface GenerationTrace {
  status: GenerationStatus;
  model: string | null;
  promptVersion: string;
  rounds: { round: number; kind: 'generate' | 'revise' | 'audit'; ok: boolean; issues: ManuscriptIssue[]; error?: string; ms: number }[];
  unresolved: ManuscriptIssue[];
  /** LLM に渡した入力の内訳 (原文を無言で切り捨てていないことの証跡)。 */
  inputCoverage: { facts: number; elithSections: { key: string; chars: number }[]; references: number };
  /** 品質レビュー (LLM・章ごとの採点と指摘)。正確性・網羅性とは別に記録する。最後の 1 回分。 */
  quality?: QualityReview | null;
  /** 3 つの検証の最終結果 (件数)。 */
  checks?: { accuracy: number; coverage: number; qualityMajor: number; qualityMinor: number };
  error?: string;
}

export interface QualityReview {
  round: number;
  chapters: { chapter: string; specificity: number; linkage: number; clarity: number; naturalness: number; comment: string }[];
  findings: { path: string; code: string; severity: 'major' | 'minor'; message: string }[];
}

export interface ReportV2Document {
  schemaVersion: 'report-v2/0.1';
  /** 組版の版 (`render.ts` の RENDER_VERSION)。違えば `rerender.ts` が組版だけ作り直す。 */
  renderVersion?: string;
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
  manuscript: Manuscript;
  generation: GenerationTrace;
  aiPredictions: { name: string; fiveYearFactId: string | null; tenYearFactId: string; relativeRiskFactId: string | null }[];
  aiPredictionDate: string | null;
  geneticRisks: { name: string; ratioFactId: string; category: string | null; incidence: string | null }[];
  geneticTestDate: string | null;
  trends: TrendSeries[];
  lifestyle: { factId: string; question: string; answer: string }[];
  lifestyleDate: string | null;
  references: Reference[];
  /** Elith 受領 JSON の顧客向け原稿 (受領の順・本文は受領どおり)。紙面に全文を出す (2026-12-09 P0)。 */
  elithText?: import('./elith-fulltext').ElithTextSection[];
  /** 受領 JSON のうち表示していないキー (あれば全文掲載の検証で FAIL)。 */
  elithUndisplayedKeys?: string[];
  /** 受領 JSON の health_age (表紙のウェルネス年齢に使う)。 */
  elithHealthAge?: number | null;
  /** Elith 原稿から LLM が番号で選んだ文 (欄・強調・表紙のテーマ・次の行動)。原稿の指紋が一致するときだけ使う (2026-12-10) */
  elithSelection?: import('./elith-select').ElithSelection | null;
  /** 旧版処理で組んだ文書 (受領原稿なし・LLM 原稿だけ)。正式な V2 では立たない。 */
  legacyLlmLayout?: boolean;
  audit: { reviewFlags: ReviewFlag[] };
  /** 承認前は true。紙面には出さない (2026-12-16 Wellfort レビュー④でフッターの文言を撤去。未承認は公開しないことで担保)。 */
  draft: boolean;
  /** LLM が設計した写真・グラフ (`visuals.ts`)。無ければ紙面は従来の表示。 */
  visuals?: import('./visuals').ReportVisuals | null;
  /** プログラムが選んだ章ごとの重要情報 (`brief.ts`)。タイル・所見の並びに使う。 */
  brief?: import('./brief').ReportBrief;
}
