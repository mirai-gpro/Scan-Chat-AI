/**
 * V2 の **合成** 固定スナップショットを作る (値はすべて作り物・実在の人物と無関係)。
 *
 * 構成は 2026-11-30 の受け渡し ZIP と同じ形 (受領 2 世代×4 本 + 納品 17 本 = 25 本) に、
 * 検証用の罠を足してある:
 *   - 遺伝子で同じ病名に 2 つの倍率 (大腸がん 4.47 / 5)
 *   - 遺伝子フォルダ 2026_10_05 と内部 test_date 2023-05-11 の食い違い
 *   - 問診フォルダ 2026_10_05 と回答日 2026-09-30
 *   - 別 UID のファイル 1 本 (除外されること)
 *   - 受領世代 2 つ (混用しないこと)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SYN_UID = '00000000-0000-4000-8000-0000000000aa';
const OTHER_UID = '00000000-0000-4000-8000-0000000000bb';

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

export function writeSyntheticSnapshot(root: string): string {
  const put = (side: 'output' | 'input', rel: string, obj: unknown) => {
    const p = join(root, 'wellfort-download', side, ...rel.split('/'));
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, JSON.stringify(obj, null, 2));
  };
  const name = (fmt: string, d: string, uid = SYN_UID) => `date/${d}/${fmt}_date_${d}_user_${uid}.json`;

  // ── 受領 2 世代 ──
  for (const [gen, wa] of [['2026_10_05', 58.9], ['2026_11_29', 59.1]] as const) {
    put('output', `date/${gen}/report_text.json`, {
      health_age: wa,
      abstract: { section_name: 'アブストラクト', text: `（合成）${gen} 世代の本文です。` },
      references: { section_name: 'リファレンス', text: '## 参照\n\n1. 厚生労働省「健康日本21（第三次）」 https://www.mhlw.go.jp/\n2. 厚生労働省「日本人の食事摂取基準（2025年版）」\n3. 厚生労働省「健康づくりのための睡眠ガイド2023」' },
    });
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
  put('input', name('Other', '2026_09_02'), env('Other', '2026-09-02', ai(0.4), { kind: 'ai_prediction' }));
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
  return join(root, 'wellfort-download');
}
