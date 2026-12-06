/**
 * V2 の **合成** データ (値も本文もすべて作り物・実在の人物と無関係)。
 *
 * 2 か所から使う:
 *   - `scripts/report-v2/synthetic.ts` … ディスクへ書き出して `verify:report-v2` / CLI に通す
 *   - `api/admin/report-v2/synthetic-run.ts` … **メモリ上だけ**で実 Gemini の生成検証に通す
 *     (サーバ側でしか Gemini キーを持たない方針のため。S3・DB には一切触れない)
 *
 * 構成は 2026-11-30 の受け渡し ZIP と同じ形 (受領 2 世代×4 本 + 納品 17 本 = 25 本) に、
 * 検証用の罠を足してある:
 *   - 遺伝子で同じ病名に 2 つの倍率 (大腸がん 4.47 / 5)
 *   - 遺伝子フォルダ 2026_10_05 と内部 test_date 2023-05-11 の食い違い
 *   - 問診フォルダ 2026_10_05 と回答日 2026-09-30
 *   - 別 UID のファイル 1 本 (除外されること)
 *   - 受領世代 2 つ (混用しないこと)
 *
 * 受領本文 (`report_text.json`) は、文章品質を評価できるよう **選定世代 2026_11_29 だけ
 * 章立てを揃えた合成の解析文**にしてある (実際の受領本文は使わない = 外部 LLM へ送らないため)。
 */
import type { ReportSource, SourceObject } from './source';
import type { SourceSide } from './types';

export const SYN_UID = '00000000-0000-4000-8000-0000000000aa';
const OTHER_UID = '00000000-0000-4000-8000-0000000000bb';

export interface SyntheticFile { side: SourceSide; relativeKey: string; json: unknown }

const env = (format: string, testDate: string, data: unknown, extra: Record<string, unknown> = {}, uid = SYN_UID) => ({
  format_id: format, schema_version: 'elith-handoff-v0.1', client_id: uid, test_date: testDate,
  subject: { sex: 'male', age: 60 }, source: { origin: 'wellfort_lab' }, ...extra, data,
});
const m = (name: string, v: number, unit: string, lo: number | null, hi: number | null) =>
  ({ name, value: String(v), value_num: v, unit, ref_low: lo, ref_high: hi });

function checkup(seed: number) {
  return { measurements: [
    m('BMI', 22.8 + seed * 0.2, '', 18.5, 24.9), m('腹囲', 80 + seed, 'cm', null, 84.9),
    m('収縮期血圧', 124 + seed, 'mmHg', null, 129), m('空腹時血糖', 104 + seed, 'mg/dL', null, 99),
    m('尿酸', 7.6 + seed * 0.2, 'mg/dL', null, 7.0), m('eGFR', 59.5 - seed, 'mL/min/1.73m2', 60, null),
    m('クレアチニン', 0.98 + seed * 0.02, 'mg/dL', null, 1.0), m('総コレステロール', 201 + seed, 'mg/dL', null, 199),
    m('LDLコレステロール', 112, 'mg/dL', null, 139), m('HDLコレステロール', 70, 'mg/dL', 40, null),
  ] };
}
const blood = (u: number, a: number) => ({ measurements: [m('尿酸', u, 'mg/dL', null, 7.0), m('HbA1c', a, '%', null, 5.9)] });

/**
 * 参考資料: 2026_11_29 世代は Elith の 11 月 29 日版と同じ構造 (番号付きの資料名の次の行に「公式参照URL」)。
 * 資料名は 12 月 5 日の完成見本の参考資料ページと同じ 11 件。URL は合成用に各省庁サイトのトップページを置く
 * (実際の受領 JSON の URL ではない)。古い世代 (2026_10_05) は別の 2 件で、世代が混ざらないことの検証に使う。
 */
const REFS_1129: [string, string][] = [
  ['厚生労働省「健康日本21（第三次）」', 'https://www.mhlw.go.jp/'],
  ['厚生労働省 e-ヘルスネット「脂質異常症」', 'https://www.e-healthnet.mhlw.go.jp/'],
  ['厚生労働省 e-ヘルスネット「高血圧」', 'https://www.e-healthnet.mhlw.go.jp/'],
  ['厚生労働省 e-ヘルスネット「CKD / 慢性腎臓病」', 'https://www.e-healthnet.mhlw.go.jp/'],
  ['厚生労働省 e-ヘルスネット「糖尿病」', 'https://www.e-healthnet.mhlw.go.jp/'],
  ['厚生労働省「日本人の食事摂取基準（2025年版）」', 'https://www.mhlw.go.jp/'],
  ['文部科学省「日本食品標準成分表（八訂）増補2023年」', 'https://www.mext.go.jp/'],
  ['厚生労働省「健康づくりのための身体活動・運動ガイド2023」', 'https://www.mhlw.go.jp/'],
  ['厚生労働省「健康づくりのための睡眠ガイド2023」', 'https://www.mhlw.go.jp/'],
  ['厚生労働省「食事バランスガイド」', 'https://www.mhlw.go.jp/'],
  ['厚生労働省委託事業 こころの耳「セルフケア」', 'https://kokoro.mhlw.go.jp/'],
];
export const SYN_REFERENCES_1129 = REFS_1129.map(([title, url]) => ({ title, url }));
const REFERENCES = '## 参照\n\n' + REFS_1129.map(([t, u], i) => `${i + 1}. 参照した公的情報源：${t}\n公式参照URL：${u}`).join('\n\n');
const REFERENCES_OLD = '## 参照\n\n1. 厚生労働省「旧世代の参考資料A」 https://www.mhlw.go.jp/\n2. 文部科学省「旧世代の参考資料B」';

/** 選定世代の合成解析文 (章立ては受領本文と同じキー)。 */
function richReportText(gen: string) {
  const s = (section_name: string, text: string) => ({ section_name, text });
  return {
    health_age: 59.1,
    abstract: s('アブストラクト', `（合成データ・${gen} 世代）2025年12月25日の健康診断では、空腹時血糖が104mg/dLで基準値の99mg/dLを上回り、尿酸は7.6mg/dLで基準値の7.0mg/dLを上回っています。eGFRは59.5で基準範囲の下限60をわずかに下回り、総コレステロールは201mg/dLで基準値の199mg/dLをわずかに上回っています。一方、血圧、BMI、腹囲、LDLコレステロール、HDLコレステロールは基準範囲内です。血液検査では尿酸が7.2mg/dLから6.5mg/dLへと下がっており、HbA1cは5.6%で基準範囲内を保っています。問診では毎日の飲酒と5〜6時間の睡眠が見られ、週5日以上のウォーキングと野菜・海藻類の毎日の摂取は続けられています。`),
    summary: s('総評', `### 総評\n\n健康診断の結果からは、血糖・尿酸・腎機能（eGFR）・総コレステロールの4つが基準範囲の境界付近にあります。どれも大きく外れてはいませんが、これらは食事、飲酒、睡眠の影響を受けやすい項目です。\n\n血液検査の尿酸は2024年12月22日の7.2mg/dLから2025年9月11日の6.5mg/dLへと下がっており、生活習慣の工夫が数値に表れている可能性があります。ウォーキングと野菜の摂取が続けられている点は大きな強みです。\n\n今後は、飲酒の頻度と睡眠時間の見直しを優先し、次回の健康診断で血糖・尿酸・eGFRの推移を確認していくことをおすすめします。`),
    blood_analysis: s('検査値の解析', `### 検査値フィードバック\n\n【空腹時血糖】104mg/dL（基準値:99mg/dL以下）。基準値を上回っています。HbA1cは5.6%（基準値:5.9%以下）で基準範囲内のため、直近の食事の影響も考えられます。結果票の判定をご確認ください。\n\n【尿酸】健康診断では7.6mg/dL（基準値:7.0mg/dL以下）で基準値を上回っていますが、血液検査では2025年9月11日に6.5mg/dLと基準範囲内でした。測定日による変動があるため、継続して確認することが大切です。\n\n【eGFR】59.5（基準値:60以上）。基準範囲の下限をわずかに下回っています。クレアチニンは0.98mg/dL（基準値:1.0mg/dL以下）で基準範囲内です。\n\n【総コレステロール】201mg/dL（基準値:199mg/dL以下）。基準値をわずかに上回っています。LDLコレステロールは112mg/dL、HDLコレステロールは70mg/dLで、いずれも基準範囲内です。\n\n【血圧・体格】収縮期血圧124mmHg、BMI 22.8、腹囲80cmで、いずれも基準範囲内です。`),
    diet: s('食事', `### 食事の考え方\n\n血糖と尿酸の両方が基準値を上回っているため、食事では「糖質のとり方」と「プリン体・果糖・アルコールのとり方」を同時に見直すことが有効です。\n\n【主食】白米やパンを毎食大盛りにせず、玄米や雑穀米、全粒粉のパンを取り入れると、食後の血糖の上がり方がゆるやかになります。\n\n【主菜】レバーや白子、干物などプリン体の多い食品は頻度を控えめにし、鶏むね肉、豆腐、卵、青魚を中心にします。\n\n【副菜】野菜・海藻類を毎日食べている習慣はそのまま続けてください。食事の最初に野菜や海藻を食べると、血糖の急な上昇を抑えやすくなります。\n\n【飲み物】清涼飲料水や果汁飲料に含まれる果糖は尿酸を上げやすいため、水やお茶を基本にします。水分を十分にとることは尿酸の排出にも役立ちます。\n\n【外食・コンビニ】丼物や麺類の単品より、定食やサラダ・サラダチキン・ゆで卵などを組み合わせることをおすすめします。`),
    exercise: s('運動', `### 運動\n\n週5日以上のウォーキングが続けられていることは、血糖や体重の管理にとって大きな強みです。この習慣はぜひ続けてください。\n\n【有酸素運動】ウォーキングのうち週2〜3回は、少し息がはずむ程度の早歩きを10分ほど取り入れると効果が高まります。\n\n【筋力トレーニング】筋肉は血糖の消費先になるため、週2回程度のスクワットやかかと上げ、壁を使った腕立て伏せなど、自宅でできる筋力トレーニングを加えることをおすすめします。\n\n【食後の活動】食後に10〜15分ほど歩くと、食後の血糖の上昇を抑えやすくなります。\n\n【注意点】強い運動は一時的に尿酸を上げることがあるため、急に負荷を上げず、運動の前後に水分をとってください。`),
    lifestyle: s('生活習慣', `### 生活習慣\n\n【飲酒】【現状評価】毎日飲酒されています。アルコールは尿酸値を上げ、睡眠の質や血糖にも影響します。【行動提案】まずは週に2日、飲まない日をつくることから始めてください。飲む日は量を決め、ビールなどプリン体の多いお酒は控えめにします。\n\n【喫煙】【現状評価】現在は喫煙されていません。禁煙を続けられていることは、血管や肺の健康にとって非常に大きな意味があります。【行動提案】この状態を続けてください。\n\n【体重管理】【現状評価】BMI 22.8、腹囲80cmで適正な範囲です。【行動提案】月に1回程度、同じ条件で体重と腹囲を測る習慣をつけると変化に気づきやすくなります。`),
    sleep: s('睡眠', `### 睡眠\n\n【現状評価】睡眠時間は5〜6時間で、睡眠の質は「良い」と回答されています。成人では6〜8時間程度の睡眠が目安とされており、睡眠時間がやや短い状態です。睡眠不足は血糖値や食欲の調整に影響することがあります。\n\n【行動提案】就寝時刻を15〜30分早めることから始め、平日と休日の起床時刻の差を1時間以内にそろえてください。寝る前の飲酒は眠りを浅くするため、就寝の3時間前までに切り上げることをおすすめします。寝る前1時間はスマートフォンやパソコンの画面を見る時間を減らし、照明を落とすと眠りに入りやすくなります。`),
    medical_visit: s('医療受診の目安', `### 医療受診の目安\n\n空腹時血糖、尿酸、eGFR、総コレステロールが基準範囲の外にあります。健康診断の結果票に記載された判定と指示をご確認のうえ、必要に応じてかかりつけ医にご相談ください。特にeGFRは腎臓の働きの目安であり、継続して推移を確認することが大切です。次回の健康診断では、これらの項目が今回からどう変化したかを確認してください。`),
    nutrients: s('必要とする栄養素', `### 必要とする栄養素\n\n【食物繊維】血糖の上昇をゆるやかにします。野菜、海藻、きのこ、大麦、玄米に多く含まれます。\n\n【カリウム】余分な塩分の排出を助けます。野菜、果物、いも類に含まれます（腎臓の働きについて医師から指示がある場合はそれに従ってください）。\n\n【良質なたんぱく質】筋肉の維持に必要です。魚、大豆製品、卵、鶏肉からとるとプリン体を抑えやすくなります。\n\n【水分】尿酸の排出を助けます。水やお茶をこまめにとってください。`),
    references: s('リファレンス', REFERENCES),
  };
}

/** 合成スナップショットの全ファイル (ディスクにもメモリにも同じものを置く)。 */
export function buildSyntheticFiles(): SyntheticFile[] {
  const files: SyntheticFile[] = [];
  const put = (side: SourceSide, relativeKey: string, json: unknown) => files.push({ side, relativeKey, json });
  const name = (fmt: string, d: string, uid = SYN_UID) => `date/${d}/${fmt}_date_${d}_user_${uid}.json`;

  // ── 受領 2 世代 ── (古い世代は薄いまま = 世代を混用しないことの検証用)
  put('output', 'date/2026_10_05/report_text.json', {
    health_age: 58.9,
    abstract: { section_name: 'アブストラクト', text: '（合成）2026_10_05 世代の本文です。' },
    references: { section_name: 'リファレンス', text: REFERENCES_OLD },
  });
  put('output', 'date/2026_11_29/report_text.json', richReportText('2026_11_29'));
  for (const gen of ['2026_10_05', '2026_11_29']) {
    put('output', `date/${gen}/health_checkup.json`, { '尿酸 [mg/dL]': [{ date: '2025-12-25', value: 8.0 }] });
    put('output', `date/${gen}/blood_test.json`, { 'HbA1c [%]': [{ date: '2025-09-11', value: 5.6 }] });
    put('output', `date/${gen}/cancer_risk.json`, { 'インデックス値 []': [{ date: '2025-12-17', value: 1.2 }] });
  }

  // ── 納品 17 本 ──
  [['2019_05_23', 3], ['2020_08_03', 2], ['2025_01_23', 1], ['2025_12_25', 0]].forEach(([d, s]) =>
    put('input', name('HealthCheckupData', d as string), env('HealthCheckupData', (d as string).replace(/_/g, '-'), checkup(s as number))));
  [['2019_05_23', 55.2], ['2020_08_03', 56.0], ['2025_12_25', 59.1]].forEach(([d, wa]) =>
    put('input', name('HealthAgeData', d as string), env('HealthAgeData', (d as string).replace(/_/g, '-'),
      { health_age: wa, actual_age: 65, computed_date: '2026-11-01', delta: (wa as number) - 65, model_version: 'CABA-v5.4' }, { kind: 'health_age' })));
  [['2024_12_22', 7.2, 5.6], ['2025_02_09', 7.1, 5.6], ['2025_05_22', 6.6, 5.4], ['2025_09_11', 6.5, 5.6]].forEach(([d, u, a]) =>
    put('input', name('BloodTestData', d as string), env('BloodTestData', (d as string).replace(/_/g, '-'), blood(u as number, a as number))));
  ['2025_08_27', '2025_12_17'].forEach((d) =>
    put('input', name('CancerRiskAssessmentData', d), env('CancerRiskAssessmentData', d.replace(/_/g, '-'), { measurements: [m('インデックス値', 1.2, '', null, null)] })));
  const ai = (k: number) => ({ items: [
    { 項目名: '脂質異常症', '5年発症率': `${8.1 + k}%`, '10年発症率': `${15.5 + k}%`, 相対リスク比: 0.7 },
    { 項目名: '大腸がん', '5年発症率': '7.9%', '10年発症率': '15.1%', 相対リスク比: 0.6 },
    { 項目名: '胃がん', '5年発症率': '6.2%', '10年発症率': '12.0%', 相対リスク比: 0.7 },
    { 項目名: '鉄欠乏性貧血', '5年発症率': '5.1%', '10年発症率': '10.0%', 相対リスク比: 0.7 },
    { 項目名: '糖尿病', '5年発症率': '4.0%', '10年発症率': '7.9%', 相対リスク比: 0.7 },
    { 項目名: 'うつ病', '5年発症率': '1.0%', '10年発症率': '2.1%', 相対リスク比: 0.9 },
  ] });
  put('input', name('Other', '2025_09_02'), env('Other', '2025-09-02', ai(0), { kind: 'ai_prediction' }));
  put('input', name('Other', '2026_09_02'), env('Other', '2026-09-02', ai(0.4), { kind: 'additional_items' }));
  put('input', name('GeneticTestResultData', '2026_10_05'), env('GeneticTestResultData', '2023-05-11', { items: [
    { name: '大腸がん', 倍率: 5, category: '消化器', 発症率: '42.3%' },
    { name: '大腸がん', 倍率: 4.47 },
    { name: '口腔がん', 倍率: 4.5, category: '消化器', 発症率: '2.46%' },
    { name: '肝臓がん', 倍率: 3.74, category: '消化器', 発症率: '8.61%' },
    { name: '喉頭がん', 倍率: 3.04, category: '呼吸器', 発症率: '1.46%' },
    { name: '精巣がん', 倍率: 2.44, category: '泌尿器・生殖器', 発症率: '0.64%' },
    { name: '胃がん', 倍率: 1.8, category: '消化器', 発症率: '5.1%' },
  ] }));
  put('input', name('LifestyleQuestionnaireData', '2026_10_05'), env('LifestyleQuestionnaireData', '2026-09-30', { answer_count: 6, answers: [
    { id: 'S-1', question: '睡眠時間', answer: '5-6', answer_label: '5〜6時間' },
    { id: 'S-2', question: '睡眠の質', answer: 'good', answer_label: '良い' },
    { id: 'A-1', question: '飲酒の頻度', answer: 'daily', answer_label: '毎日飲む' },
    { id: 'A-2', question: '喫煙', answer: 'past', answer_label: '過去に吸っていたが、現在は吸わない' },
    { id: 'E-1', question: 'ウォーキングの頻度', answer: '5', answer_label: '週5日以上' },
    { id: 'D-1', question: '野菜・海藻類を食べる頻度', answer: 'daily', answer_label: 'ほぼ毎日' },
  ] }, { kind: 'interview' }));
  // 罠: 別 UID (除外されること)。※ 25 本とは別に 1 本足す
  put('input', name('BloodTestData', '2025_10_01', OTHER_UID), env('BloodTestData', '2025-10-01', blood(9.9, 9.9), {}, OTHER_UID));
  return files;
}

/** メモリ上の取得元 (S3 にもディスクにも触れない)。 */
export class MemorySource implements ReportSource {
  readonly label = 'synthetic-memory';
  private readonly bytes = new Map<string, Uint8Array>();
  constructor(files: SyntheticFile[]) {
    const enc = new TextEncoder();
    for (const f of files) this.bytes.set(`${f.side}/${f.relativeKey}`, enc.encode(JSON.stringify(f.json, null, 2)));
  }
  async list(): Promise<SourceObject[]> {
    return [...this.bytes].map(([k, v]) => {
      const i = k.indexOf('/');
      return { side: k.slice(0, i) as SourceSide, relativeKey: k.slice(i + 1), size: v.byteLength };
    }).sort((a, b) => (a.side + a.relativeKey).localeCompare(b.side + b.relativeKey));
  }
  async read(side: SourceSide, relativeKey: string): Promise<Uint8Array> {
    const b = this.bytes.get(`${side}/${relativeKey}`);
    if (!b) throw new Error('not found');
    return b;
  }
}
