/**
 * Elith 自動納品の **権利 (entitlement) と「揃った」判定** を所有する唯一のモジュール。
 *
 * 正本: `docs/subscription/kit_lifecycle_and_handoff_management_spec.md` §4.3.1
 *
 * 【なぜ切り出すか】夜間 cron (`/api/cron/elith-deliver`) は従来
 *   ①母集団 = スペシャルアカウントのみ ②条件 = 問診済 ∧ スキャン済 の**固定2条件**だった。
 *   契約者 (コースプラン) を拾わず、血液・がんリスク・遺伝子・AI疾病予測も条件に入っていない。
 *   ここを「プランごとの `required_formats` を総当たり」へ一般化する。規則を
 *   `elith-delivery.ts` に散らすと二重管理になるので、**判定はこのファイルだけ**が持つ。
 *
 * 【マスタの所在 — 新しい表を作らない】
 *   権利と必要 format の正本は **Wellfort 側**にある:
 *     - 単品      : `public.single_product_spec` (`entitled_elith` / `required_formats`)
 *     - サブスク  : `public.plan_compositions` (`per_year`/`interval_months`) + `test_kits.format_id`
 *   Scan-Chat-AI に `elith_delivery_spec` を作ると**二重管理**になるため作らない。
 *   ただし現状 `app_bridge` が公開しているのは `customer_account` / `subscription` /
 *   `kit_shipment` の 3 つだけで、**上のマスタは Web から読めない**。
 *   → 橋渡しが通るまでの間は `app_config` の `elith.plan_formats` で plan_code → format を持つ
 *     (運用パラメータなので app_config が置き場所・CLAUDE.md「設定値の置き場所」)。
 *     **app_bridge にマスタの view が生えたら、この resolver の供給元だけ差し替える。**
 *
 * 【fail-closed】plan_code が未知 / 対応が引けないときは **納品しない**。
 *   「分からないから出す」は誤納品 (他人の検査が混ざる・未決済者へ出る) に直結する。
 *   ただし**黙って落とさない** — 理由を必ず結果に載せて admin と cron 応答から見えるようにする。
 */

import { cfg } from './app-config';
import { isDerivedHealthcheckBlood } from './blood-subset';
import { getBridgeSupabase } from './supabase';

/** Elith の format_id。納品セットの単位 (`elith_s3_data_handoff_spec §2`)。 */
export type ElithFormat =
  | 'HealthCheckupData'
  | 'LifestyleQuestionnaireData'
  | 'BloodTestData'
  | 'CancerRiskAssessmentData'
  | 'GeneticTestResultData'
  | 'Other'
  | 'HealthAgeData';

/**
 * format_id → 「揃った」をどこで確かめるか。
 *
 * - `testType` … `diagnosis.test_artifacts` に status=active の行があるか
 * - `interview` … `diagnosis.interview_completions` に行があるか
 * - `nonBlocking` … **揃い判定に含めない**。HealthAgeData は当社が算出して同梱するもので、
 *   検査の到着を待つ性質のものではない (§4.3.1「HealthAge は非ブロッカー」)。
 */
const FORMAT_SOURCE: Record<ElithFormat, { testType?: string; interview?: true; nonBlocking?: true }> = {
  HealthCheckupData:          { testType: 'health_checkup' },
  BloodTestData:              { testType: 'blood' },
  CancerRiskAssessmentData:   { testType: 'cancer_urine' },
  GeneticTestResultData:      { testType: 'genetics' },
  Other:                      { testType: 'ai_prediction' },
  LifestyleQuestionnaireData: { interview: true },
  HealthAgeData:              { nonBlocking: true },
};

const ALL_FORMATS = Object.keys(FORMAT_SOURCE) as ElithFormat[];

/** 文字列を既知の format_id に正規化する。未知は null (捏造しない)。 */
export function toFormat(raw: string): ElithFormat | null {
  const t = raw.trim();
  return (ALL_FORMATS as string[]).includes(t) ? (t as ElithFormat) : null;
}

/**
 * plan_code → 必要 format の対応表を `app_config` から読む。
 *
 * 書式 (1 行 1 プラン・カンマ区切り):
 *   `plan_code=HealthCheckupData|LifestyleQuestionnaireData, other_plan=...`
 *
 * **解釈できない要素は黙って捨てず無視し、その plan は「未知」として扱う** (fail-closed)。
 */
export function planFormatMap(read: (k: string) => string = cfg): Map<string, ElithFormat[]> {
  const out = new Map<string, ElithFormat[]>();
  const raw = (read('elith.plan_formats') ?? '').trim();
  if (!raw) return out;
  for (const entry of raw.split(',')) {
    const [codeRaw, formatsRaw] = entry.split('=');
    const code = (codeRaw ?? '').trim();
    if (!code || !formatsRaw) continue;
    const formats = formatsRaw
      .split('|')
      .map((f) => toFormat(f))
      .filter((f): f is ElithFormat => f !== null);
    if (formats.length) out.set(code, formats);
  }
  return out;
}

/** 納品対象の候補 1 件。 */
export interface EntitledUser {
  uid: string;
  /** 'subscription' = 契約者 / 'single' = 単品・スペシャル。 */
  kind: 'subscription' | 'single';
  planCode: string | null;
  /** 揃うべき format。null = 対応を引けなかった (fail-closed で納品しない)。 */
  requiredFormats: ElithFormat[] | null;
}

/**
 * **契約者 (コースプラン) の母集団**を `app_bridge.subscription` から取る。
 *
 * - **`status='active'` だけ**。`create-order` は決済前に `status:'pending'` で契約行を作るので、
 *   pending を権利ありと読むと**未決済の人へ納品してしまう** (実装上の既知の仕様違反)。
 * - bridge が引けない環境では空を返す (納品しない = fail-closed)。
 */
export async function listEntitledSubscribers(
  read: (k: string) => string = cfg,
): Promise<EntitledUser[]> {
  const sb = getBridgeSupabase();
  if (!sb) return [];
  const map = planFormatMap(read);
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (sb as any)
      .from('subscription')
      .select('diagnostic_user_id, plan_code, status')
      .eq('status', 'active');
    if (error || !data) return [];
    const seen = new Set<string>();
    const out: EntitledUser[] = [];
    for (const r of data as { diagnostic_user_id?: string; plan_code?: string | null }[]) {
      const uid = (r.diagnostic_user_id ?? '').trim().toLowerCase();
      if (!uid || seen.has(uid)) continue;
      seen.add(uid);
      const planCode = (r.plan_code ?? '').trim() || null;
      out.push({
        uid,
        kind: 'subscription',
        planCode,
        requiredFormats: planCode ? (map.get(planCode) ?? null) : null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** 支払済みの単品購入 1 件 (`single-purchases.ts` が wellfort-site から引く)。 */
export interface SinglePurchase {
  uid: string;
  productId: string;
  /** 決済日時 (ISO)。 */
  paidAt: string;
}

/**
 * **1 回版の AI疾病予防報告書** の商品 ID と、揃うべき format。
 * 載っていない商品 (1 年間版など) は**仕様を引けない = 納品しない** (理由は結果に出る)。
 */
const SINGLE_REPORT_FORMATS: ElithFormat[] = ['HealthCheckupData', 'LifestyleQuestionnaireData'];
export const SINGLE_REPORT_PRODUCTS: ReadonlySet<string> = new Set([
  '2a50e538-fcad-4134-8915-7983cdec05f0',
  '4ebc9db7-a991-40ef-b0f6-fbe131f62856',
]);

/**
 * **単品購入を納品の権利へ直す** (DB に触れない純粋関数)。
 *
 * 1 回の購入 = 1 回の納品。**その購入より後に納品があれば、権利は使用済み**とみなす。
 * これが無いと、1 回買った人が別の年の結果を足すたびに納品され続ける。
 *
 * @param lastDeliveredAt uid → 本番受取領域への最後の納品日時。
 *   **`null` を渡すと判定をしない** (admin の一括ボタン = 作り直しのため)。
 */
export function singlePurchaseEntitlements(
  purchases: readonly SinglePurchase[],
  lastDeliveredAt: ReadonlyMap<string, string> | null,
): { entitled: EntitledUser[]; used: string[] } {
  const byUid = new Map<string, SinglePurchase[]>();
  for (const p of purchases) {
    const uid = p.uid.trim().toLowerCase();
    if (!uid || !Number.isFinite(Date.parse(p.paidAt))) continue;
    byUid.set(uid, [...(byUid.get(uid) ?? []), p]);
  }
  const entitled: EntitledUser[] = [];
  const used: string[] = [];
  for (const [uid, list] of byUid) {
    const last = Date.parse(lastDeliveredAt?.get(uid) ?? '');
    const open = list.filter((p) => !Number.isFinite(last) || Date.parse(p.paidAt) > last);
    if (open.length === 0) { used.push(uid); continue; }
    const known = open.find((p) => SINGLE_REPORT_PRODUCTS.has(p.productId));
    entitled.push({
      uid,
      kind: 'single',
      planCode: (known ?? open[0]).productId,
      requiredFormats: known ? [...SINGLE_REPORT_FORMATS] : null,
    });
  }
  return { entitled, used };
}

/**
 * 契約者と単品を 1 つの名簿にする。
 * **必要 format が引けている契約を優先する** — 単品の条件 (問診+健診) で先に出すと、
 * 同じ受診日が「納品済み」になり、後から揃う血液・がん等がその回で出なくなる。
 */
export function mergeEntitled(subscribers: EntitledUser[], singles: EntitledUser[]): EntitledUser[] {
  const norm = (u: string) => u.trim().toLowerCase();
  const covered = new Set(subscribers.filter((s) => s.requiredFormats?.length).map((s) => norm(s.uid)));
  const take = singles.filter((s) => !covered.has(norm(s.uid)));
  const bySingle = new Set(take.map((s) => norm(s.uid)));
  return [...subscribers.filter((s) => !bySingle.has(norm(s.uid))), ...take];
}

/** 揃い状況の内訳 (1 uid ぶん)。紙面ではなく監査・cron 応答に出す。 */
export interface ReadyCheck {
  ready: boolean;
  /** 揃っていない format。 */
  missing: ElithFormat[];
  /** 判定に使った format (nonBlocking を除いたもの)。 */
  checked: ElithFormat[];
}

/**
 * `required_formats` が全部揃っているかを uid ごとに判定する。
 *
 * `test_artifacts` (status=active) と `interview_completions` の**有無**だけを見る。
 * 回 (cycle) の窓で絞る仕組みは契約テーブルが埋まってから (§4.3.1 の cadence)。
 * ここで日付の窓を推測で入れると、**揃っているのに出ない**が黙って起きる。
 */
/**
 * **人間ドック由来の派生 blood を「揃った」に数えない** (発注者裁定 Q-4 / D-1)。
 *
 * 【なぜ要るか】`BloodTestData` の揃い判定は `test_type='blood'` の active 行の
 * **有無だけ**を見る。派生をそのまま数えると、**実際のデメカル血液検査が届く前に
 * 「揃った」と判定され、毎晩 23:00 JST の cron が納品を発火し得る**。
 * しかも `elith_deliveries` の unique + `skipDelivered` で**同じ bundle_date では
 * 二度と再送されない**ので、後からデメカルが届いても手遅れになる。
 *
 * 業務要件は**年 3 回のデメカル ＋ 人間ドック由来 1 回**であり、
 * **派生は通常血液検査の代替ではない。**
 *
 * ⚠️ **守ること (発注者の明示指示)**
 *   - 除外は **`imported_by` の完全一致 1 本**。前方一致・部分一致にしない。
 *   - **`source='user_upload'` 全体を除外しない。** 将来「利用者が血液検査の紙を
 *     スキャンする」経路ができたとき、それを誤って排除するため。
 *   - **`blood` 以外の format の判定は 1 文字も変えない**
 *     (health_checkup / cancer_urine / genetics / ai_prediction / interview)。
 *   - **納品側からは外さない。** readiness に数えない / 納品に含める、を混同しない。
 */
export function countsTowardReadiness(
  r: { test_type: string; imported_by?: string | null },
): boolean {
  // 判定は `isDerivedHealthcheckBlood()` 1 本に委ねる (文字列比較を複製しない)。
  return !isDerivedHealthcheckBlood(r);
}

export async function checkFormatsReady(
  uids: string[],
  requiredByUid: Map<string, ElithFormat[] | null>,
): Promise<Record<string, ReadyCheck>> {
  const out: Record<string, ReadyCheck> = {};
  const clean = Array.from(new Set(uids.map((u) => u.trim().toLowerCase()).filter(Boolean)));
  for (const u of clean) out[u] = { ready: false, missing: [], checked: [] };
  if (clean.length === 0) return out;

  // 必要な test_type を集める (要らない問い合わせをしない)。
  const neededTypes = new Set<string>();
  let needInterview = false;
  for (const u of clean) {
    for (const f of requiredByUid.get(u) ?? []) {
      const src = FORMAT_SOURCE[f];
      if (src.testType) neededTypes.add(src.testType);
      if (src.interview) needInterview = true;
    }
  }

  const have: Record<string, Set<string>> = {};   // uid → 所持 test_type
  const interviewed = new Set<string>();
  for (const u of clean) have[u] = new Set();

  try {
    const { getServerSupabase } = await import('./supabase');
    const srv = getServerSupabase();
    if (!srv) return out; // 引けない = 納品しない (fail-closed)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const diagnosis = (srv as any).schema('diagnosis');

    if (neededTypes.size) {
      const { data } = await diagnosis
        .from('test_artifacts')
        // imported_by も引く — 人間ドック由来の派生 blood を揃い判定から外すため (下)。
        .select('diagnostic_user_id, test_type, imported_by')
        .eq('status', 'active')
        .in('test_type', Array.from(neededTypes))
        .in('diagnostic_user_id', clean);
      for (const r of (data ?? []) as { diagnostic_user_id: string; test_type: string; imported_by: string | null }[]) {
        if (!countsTowardReadiness(r)) continue;
        have[r.diagnostic_user_id?.toLowerCase()]?.add(r.test_type);
      }
    }
    if (needInterview) {
      const { data } = await diagnosis
        .from('interview_completions')
        .select('diagnostic_user_id')
        .in('diagnostic_user_id', clean);
      for (const r of (data ?? []) as { diagnostic_user_id: string }[]) {
        interviewed.add(String(r.diagnostic_user_id).toLowerCase());
      }
    }
  } catch {
    return out; // 判定できない = 納品しない
  }

  for (const u of clean) {
    out[u] = decideReady(requiredByUid.get(u), have[u], interviewed.has(u));
  }
  return out;
}

/**
 * **揃ったかの判定そのもの** (DB に触れない純粋関数)。
 * 問い合わせと分けてあるのは、ここが唯一の判断で、検査で固定したいのがここだから
 * (`npm run verify:elith-entitlement`)。
 *
 * - 仕様不明 (`null` / 空) は **ready=false** (fail-closed)。
 * - `nonBlocking` (HealthAgeData) は判定に数えない。
 */
export function decideReady(
  required: ElithFormat[] | null | undefined,
  haveTypes: Set<string>,
  interviewed: boolean,
): ReadyCheck {
  if (!required || required.length === 0) return { ready: false, missing: [], checked: [] };
  const checked = required.filter((f) => !FORMAT_SOURCE[f].nonBlocking);
  const missing = checked.filter((f) => {
    const src = FORMAT_SOURCE[f];
    if (src.interview) return !interviewed;
    return src.testType ? !haveTypes.has(src.testType) : false;
  });
  return { ready: missing.length === 0, missing, checked };
}

/**
 * **自動納品 (cron) と一括ボタンの母集団を組む** (DB に触れない純粋関数)。
 *
 * 正本: `docs/specs/special_account_management_spec_20261001.md` §17 / §18.2 / §9.5。
 *
 * 【P1 でここを切り出した理由】従来は `elith-delivery.ts` の中で
 * `listSpecialAccounts()` の uid と契約者を直接 union していたため、
 * **「スペシャルが cron に乗っていないこと」を機械で固定できなかった**。
 * ここは**静かに壊れる**場所 (契約者が納品されなくなっても画面は正常に見える) なので、
 * 判定を純粋関数に出して `verify:special-account-management` A-1〜A-5 で見張る。
 *
 * 【スペシャルは 1 件も入れない】`specialUids` は**登録簿にある uid を全部**渡す。
 * `isSpecialAccount()` が false になる uid (= 除外リストに入っている uid) も外す —
 * **緊急停止した人が自動納品だけ生き残る**のは逆である。
 * スペシャルの納品は `/admin/special-accounts` の［Elith納品］だけが起動する (§9.1)。
 *
 * 【単品 (非スペシャル) はここに残る】EC で単品を買った人は契約行を持たないので
 * `singlePurchaseEntitlements` → `mergeEntitled` で `subscribers` に合流する (2026-12-29)。スペシャル登録簿とは別の供給元なので、
 * スペシャルを外しても単品・契約者は従来どおり自動納品される。
 */
export interface DeliveryPopulation {
  /** 納品判定にかける uid (小文字・重複なし)。 */
  uids: string[];
  /** uid → 必要 format。null = 仕様を引けない (fail-closed で納品しない)。 */
  requiredByUid: Map<string, ElithFormat[] | null>;
  /** スペシャルとして母集団から外した uid。**黙って落とさないため**に返す。 */
  excludedSpecial: string[];
}

export function buildDeliveryPopulation(input: {
  /** スペシャルアカウント登録簿の uid (**除外リストに入っているものも含めて全部**)。 */
  specialUids: string[];
  /** `app_bridge.subscription` の status='active' から引いた契約者・単品。 */
  subscribers: EntitledUser[];
}): DeliveryPopulation {
  const norm = (u: string): string => u.trim().toLowerCase();
  const special = new Set(input.specialUids.map(norm).filter(Boolean));

  const requiredByUid = new Map<string, ElithFormat[] | null>();
  const uids: string[] = [];
  const excludedSpecial: string[] = [];

  for (const s of input.subscribers) {
    const uid = norm(s.uid);
    if (!uid) continue;
    if (special.has(uid)) {
      // スペシャルに登録されている人は、契約者として引けても cron では出さない。
      // (両方に登録される運用は想定しないが、起きたときに本番へ出る側へ倒さない)
      if (!excludedSpecial.includes(uid)) excludedSpecial.push(uid);
      continue;
    }
    if (requiredByUid.has(uid)) continue;
    requiredByUid.set(uid, s.requiredFormats ?? null);
    uids.push(uid);
  }

  for (const u of special) if (!excludedSpecial.includes(u)) excludedSpecial.push(u);

  return { uids, requiredByUid, excludedSpecial };
}
