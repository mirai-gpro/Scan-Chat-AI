/**
 * ReportV2Document → A4 縦 HTML。**決定論。LLM の出力は文字列としてエスケープして差すだけ。**
 *
 * - 章の順は 2026-12-05 の見本 (21 ページ) に合わせる。**材料が無い章は出さない** (ページ数は固定しない)。
 * - 顧客の紙面に S3 / JSON / Elith / UID / モデル名 / 監査情報を出さない。
 * - グラフはコードで描く (CSS の棒)。順位・縮尺もここで決める。
 * - 写真は任意 (`assets.photos`)。無ければ写真なしのプレーン版になる (グラフは残る)。
 *
 * 【未了】見本 HTML ソース (CSS・ロゴ・写真) は未受領。色・余白は見本 PDF の目視トレース。
 * 受領したら CSS をそちらへ差し替える。
 */
import { CHECK_SHEETS, EXERCISES, MENUS, NOTES } from './catalog';
import { fmtNum, outOfRange, refLabel, valueWithUnit } from './compose';
import type { EvidenceText, Fact, ReportV2Document } from './types';

export interface RenderAssets {
  wellfortLogo?: string;
  welltectLogo?: string;
  photos?: Partial<Record<'diet' | 'exercise' | 'sleep' | 'alcohol' | 'checkup' | 'food', string>>;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const attr = (s: string) => esc(s);

const jpDate = (iso: string | null) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}年${m}月${d}日`;
};
const slashDate = (iso: string) => iso.replace(/-/g, '/');

function li(items: (EvidenceText | string)[], tone: 'good' | 'warn') {
  const xs = items.map((t) => (typeof t === 'string' ? t : t.text)).filter(Boolean);
  if (!xs.length) return '<p class="muted">該当する記録はありません。</p>';
  return `<ul class="dots ${tone}">${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
}

function header(doc: ReportV2Document, a: RenderAssets) {
  return `<header class="ph">
  <div class="logos">${a.wellfortLogo ? `<img src="${attr(a.wellfortLogo)}" alt="Wellfort" class="lg1">` : '<b>Wellfort</b>'}${a.welltectLogo ? `<img src="${attr(a.welltectLogo)}" alt="welltect" class="lg2">` : ''}</div>
  <div class="ph-r"><b>AI疾病予防報告書</b>${doc.patientDisplay.checkupDate ? `<span>健診日：${esc(jpDate(doc.patientDisplay.checkupDate))}</span>` : ''}</div>
</header>`;
}

function page(doc: ReportV2Document, a: RenderAssets, eyebrow: string, title: string, lead: string, body: string, photo?: string) {
  return `<section class="page">${header(doc, a)}
  <p class="eyebrow">${esc(eyebrow)}</p><h1>${esc(title)}</h1>${lead ? `<p class="lead">${esc(lead)}</p>` : ''}
  ${photo ? `<div class="photo" style="background-image:url('${attr(photo)}')"></div>` : ''}
  ${body}
</section>`;
}

const note = (s: string, tone: '' | 'warm' = '') => `<div class="note ${tone}">${esc(s)}</div>`;
const card = (title: string, inner: string) => `<div class="card"><h3>${esc(title)}</h3>${inner}</div>`;

function bars(rows: { label: string; value: number; display: string; sub: string }[]) {
  const max = Math.max(...rows.map((r) => r.value), 0) || 1;
  return `<div class="card bars">${rows.map((r) => `
    <div class="bar-row"><span class="bl">${esc(r.label)}</span>
      <span class="track"><span class="fill" style="width:${Math.max(2, Math.round((r.value / max) * 100))}%"></span></span>
      <span class="bv">${esc(r.display)}</span></div>
    <div class="bar-sub">${esc(r.sub)}</div>`).join('')}</div>`;
}

function checkTable(items: string[]) {
  const days = ['月', '火', '水', '木', '金', '土', '日'];
  return `<table class="check"><thead><tr><th>行動項目</th>${days.map((d) => `<th>${d}</th>`).join('')}</tr></thead>
<tbody>${items.map((i) => `<tr><td>${esc(i)}</td>${days.map(() => '<td><span class="box"></span></td>').join('')}</tr>`).join('')}</tbody></table>`;
}

const WEEKS = [
  ['第1週', '現在の食習慣をベースに、無理なく始められる一歩を試します。食事に海藻や野菜の副菜を一品添え、水やお茶を意識します。'],
  ['第2週', '主食・主菜・副菜が揃ったメニューを意識的に選び、組み合わせを整えます。'],
  ['第3週', '大豆製品や異なる種類の野菜を取り入れ、食材の種類を広げます。'],
  ['第4週', 'これまでの実行結果を振り返り、続けやすかった献立と習慣を選びます。'],
];

export function renderReportV2(doc: ReportV2Document, assets: RenderAssets = {}): string {
  const facts = new Map(doc.facts.map((f) => [f.factId, f]));
  const F = (id: string | null | undefined) => (id ? facts.get(id) : undefined);
  const pages: string[] = [];
  const p = assets.photos ?? {};
  const pd = doc.patientDisplay;

  // ── 1 表紙 + 5 つの行動 ──
  const actionCards = doc.text.actions.map((ac, i) => `
    <div class="act ${i === 4 ? 'wide' : ''}">${p[ac.theme] ? `<div class="act-photo" style="background-image:url('${attr(p[ac.theme]!)}')"></div>` : ''}
      <div class="act-b"><span class="num">${['I', 'II', 'III', 'IV', 'V'][i] ?? i + 1}</span>
      <h3>${esc(ac.title.text)}</h3><p>${esc(ac.rationale.text)}</p><p class="track">記録：${esc(ac.trackingLabel)}</p></div></div>`).join('');
  pages.push(`<section class="page cover">
  <div class="cover-top"><div class="logos">${assets.wellfortLogo ? `<img src="${attr(assets.wellfortLogo)}" alt="Wellfort" class="lg1 big">` : '<b>Wellfort</b>'}${assets.welltectLogo ? `<img src="${attr(assets.welltectLogo)}" alt="welltect" class="lg2">` : ''}</div><span class="brandline">WELLTECT / HEALTH REPORT</span></div>
  <h1 class="ttl">AI疾病予防報告書</h1><p class="sub">Powered by Welltect AI Health Analysis</p>
  <p class="name">${esc(pd.name)}様</p><p class="sub2">検査結果と生活習慣から導く、これからの行動プラン</p>
  ${pd.wellnessAge != null ? `<div class="band"><span>ウェルネス年齢</span><b>${esc(fmtNum(pd.wellnessAge))}</b><span>歳</span>
    <div class="band-r">${pd.age != null ? `実年齢 ${esc(pd.age)}歳（${esc(jpDate(pd.wellnessAgeTestDate))}の検査時）<br>` : ''}検査日：${esc(jpDate(pd.wellnessAgeTestDate))}</div></div>` : ''}
  ${doc.text.actions.length ? `<p class="eyebrow">YOUR MONTHLY ACTION PLAN</p><h2 class="big">今月から始める <em>${doc.text.actions.length}</em> つの行動</h2>
  <p class="lead">良い習慣は続け、気になる検査値は放置しない。「何をしたか」を毎日記録して、行動を見える化しましょう。</p>
  <div class="acts">${actionCards}</div>` : ''}
  <p class="fine">${esc(NOTES.cover)}</p>
</section>`);

  // ── 2 食事アドバイス要約 ──
  pages.push(page(doc, assets, 'DIET ADVICE · HEALTH ACTION PLAN', '食事アドバイス｜今月の取り組み',
    '今月の食事のポイントをまとめました。詳しい食材と献立例は後半のページで紹介します。',
    `<div class="g2">${card('今回、特に見直したいこと', li(doc.text.dietFocus, 'warn'))}${card('すでに良い習慣', li(doc.text.dietGood, 'good'))}</div>
    <h2>食材の選び方</h2><div class="g3">${card('主食', '<p>白米に大麦などを組み合わせ、野菜の副菜も活用。</p>')}${card('主菜', '<p>魚・大豆製品や脂身の少ない肉を選ぶ。</p>')}${card('副菜・汁物', '<p>野菜、きのこ、海藻と、水分補給の工夫。</p>')}</div>
    <h2>1か月の食事改善プラン</h2><div class="g2 weeks">${WEEKS.map(([, t], i) => `<div class="wk"><b>Week ${i + 1}</b><span>${esc(t.split('。')[0])}</span></div>`).join('')}</div>
    ${note(NOTES.diet)}`, p.diet));

  // ── 3 今回の結果のポイント ──
  const cur = doc.facts.filter((f) => f.domain === 'lab' && doc.text.needsAttention.concat(doc.text.strengths).some((t) => t.evidenceIds.includes(f.factId)));
  const tiles = cur.slice(0, 4).map((f) => {
    const r = outOfRange(f);
    return `<div class="tile ${r === 'in' ? 'ok' : 'chk'}"><span>${esc(f.name)}</span><b>${esc(typeof f.value === 'number' ? fmtNum(f.value) : f.value)}</b><small>${esc(f.unit ?? '')}${f.unit ? ' ／ ' : ''}${esc(refLabel(f))}</small></div>`;
  }).join('');
  pages.push(page(doc, assets, 'SUMMARY · THE KEY FINDINGS', '今回の結果のポイント', 'よい点を評価し、確認すべき検査値と行動を明確にします。',
    `${tiles ? `<div class="tiles">${tiles}</div>` : ''}
    <div class="g2">${card('できていること ― 継続', li(doc.text.strengths, 'good'))}${card('改善・確認が必要', li(doc.text.needsAttention, 'warn'))}</div>
    ${doc.text.priorityAction ? `<div class="note strong"><b>今月の優先行動：</b>${esc(doc.text.priorityAction.text)}</div>` : ''}`));

  // ── 4 AI 疾病予測 ──
  const ai = doc.aiPredictions.slice(0, 5).map((x) => F(x.tenYearFactId)).filter((f): f is Fact => !!f);
  if (ai.length) {
    pages.push(page(doc, assets, `AI RISK FORECAST · ${slashDate(doc.aiPredictionDate ?? '').replace(/\//g, '.')}`, 'AI疾病予測｜将来リスクの見える化',
      '5年・10年の発症予測を、相対リスクとの違いに注意しながら確認しましょう。',
      `<div class="g2">${card('読み方', `<p>${esc(NOTES.aiPrediction)}</p>`)}${card('今回掲載した予測', `<p>${esc(jpDate(doc.aiPredictionDate))}のAI疾病予測から、10年発症率が高い${ai.length}項目を紹介しています。</p>`)}</div>
      <h2>10年発症率：上位${ai.length}項目</h2>
      ${bars(ai.map((f) => ({ label: f.name, value: Number(f.value), display: `${fmtNum(Number(f.value))}%`,
        sub: `5年発症率 ${f.attrs?.five_year ?? '—'} ／ 相対リスク比 ${f.attrs?.relative_risk ?? '—'}倍` })))}
      ${note(NOTES.aiRanking)}`));
  }

  // ── 5 遺伝子 ──
  const gn = doc.geneticRisks.slice(0, 5).map((x) => ({ x, f: F(x.ratioFactId) })).filter((y): y is { x: typeof doc.geneticRisks[number]; f: Fact } => !!y.f);
  const gConflicts = doc.audit.reviewFlags.filter((r) => r.code === 'genetic_duplicate_conflict');
  if (gn.length) {
    pages.push(page(doc, assets, `GENETIC RISK · TEST ${slashDate(doc.geneticTestDate ?? '').replace(/\//g, '.')}`, '遺伝子検査｜体質のリスク傾向',
      '遺伝子検査で示されたリスク倍率は確率とは異なり、体質の傾向を示す指標です。',
      `<div class="g2">${card('遺伝的傾向とは', `<p>${esc(NOTES.genetic)}</p>`)}${card('検査結果について', `<p>遺伝子検査の結果（検査日 ${esc(jpDate(doc.geneticTestDate))}）から、倍率の高い順に上位${gn.length}件を表示しています。</p>`)}</div>
      <h2>相対リスク上位${gn.length}件</h2>
      ${bars(gn.map(({ x, f }) => ({ label: f.name, value: Number(f.value), display: `${fmtNum(Number(f.value))}倍`,
        sub: [x.category ? `カテゴリ：${x.category}` : '', x.incidence ? `発症率 ${x.incidence}` : ''].filter(Boolean).join(' ／ ') })))}
      ${gConflicts.length ? note(`一部の項目は検査結果に異なる数値が記録されているため、確認が済むまで掲載を控えています（${gConflicts.length}件）。`, 'warm') : ''}
      ${note(NOTES.geneticRanking)}`));
  }

  // ── 6 気になる数値と次の行動 ──
  if (doc.text.findings.length) {
    const cards = doc.text.findings.map((c) => {
      const fs = c.factIds.map((id) => F(id)).filter((f): f is Fact => !!f);
      return `<div class="card find"><span class="badge">確認</span><h3>${esc(c.area)}</h3>
        <p class="fv">${esc(fs.map((f) => `${f.name} ${valueWithUnit(f)}`).join('、'))}</p>
        <p class="muted">${esc(fs.map((f) => refLabel(f)).filter(Boolean).join('／'))}</p>
        ${c.nextAction.text ? `<p class="next">${esc(c.nextAction.text)}</p>` : ''}</div>`;
    }).join('');
    pages.push(page(doc, assets, 'HEALTH CHECKUP · RESULTS & ACTIONS', '気になる数値と、次にとる行動',
      '気になる検査値を確認し、これからの行動につなげましょう。', `<div class="g2">${cards}</div>${note(NOTES.findings)}`));
  }

  // ── 7 推移 ──
  const series = doc.trends.filter((t) => t.kind === 'BloodTestData').slice(0, 4);
  if (series.length) {
    const box = series.map((s) => {
      const max = Math.max(...s.points.map((x) => x.value)) || 1;
      return card(`血液検査：${s.name}（過去${s.points.length}回）`, `<div class="trend">${s.points.map((x) => `
        <div class="tr"><span>${esc(slashDate(x.date))}</span><span class="track sm"><span class="fill" style="width:${Math.round((x.value / max) * 100)}%"></span></span><b>${esc(fmtNum(x.value))} ${esc(s.unit)}</b></div>`).join('')}</div>`);
    }).join('');
    pages.push(page(doc, assets, 'HEALTH DATA · HISTORY', '検査値の推移と見方', '過去の値を時系列に並べ、いつ測った結果かを明示します。',
      `<div class="g2">${box}</div><div class="g2">${card('数字を比較するときの注意', li(['上段は血液検査の同一系列データです。', '健診の値は別の系列として区別しています。', '単位や検査系が異なる値は線で結びません。'], 'good'))}</div>${note(NOTES.trend)}`));
  }

  // ── 8 食材の選び方 ──
  pages.push(page(doc, assets, 'DIET ADVICE · FOOD CHOICES', '食事｜食材の選び方', '毎日の献立で選びやすい食材を、具体例とともに紹介します。',
    `<div class="rows">${[['主食', '大麦・オート麦を取り入れ、量と組み合わせを確認。'], ['主菜', '魚、大豆製品、脂身の少ない肉を中心に選ぶ。'], ['副菜', '野菜・海藻・きのこを組み合わせる。'], ['飲み物', '水・お茶をこまめに。水分制限の指示がある場合は医師の指示を優先。'], ['調理法', 'だし・香辛料を使い、濃い味付けや加工食品は控えめに。']]
      .map(([k, v], i) => `<div class="row"><span class="rn">${String(i + 1).padStart(2, '0')}</span><b>${esc(k)}</b><span>${esc(v)}</span></div>`).join('')}</div>
    <div class="g2">${card('問診でできていること', li(doc.text.dietGood, 'good'))}${card('改善候補', li(doc.text.dietFocus, 'warn'))}</div>${note(NOTES.diet)}`, p.food));

  // ── 9-10 メニュー例 ──
  const half = Math.ceil(MENUS.length / 2);
  [MENUS.slice(0, half), MENUS.slice(half)].forEach((ms, i) => {
    pages.push(page(doc, assets, `FOOD EXAMPLES · ${MENUS.length} MENUS`, `具体的なメニュー例｜${i ? '後半' : '前半'}`, '',
      `<div class="menus">${ms.map((m) => `<div class="menu"><span class="cat">${esc(m.category)}</span><div><b>${esc(m.name)}</b><p>${esc(m.description)}</p></div></div>`).join('')}</div>`));
  });

  // ── 11 4 週間 ──
  pages.push(page(doc, assets, 'DIET · FOUR-WEEK PLAN', '4週間の食事改善プラン', '今月は一度に全てを変えず、週ごとに実行と振り返りを行います。',
    `${WEEKS.map(([w, t], i) => `<div class="w4"><span>W${i + 1}</span><div><b>${esc(w)}</b><p>${esc(t)}</p></div></div>`).join('')}
    ${card('コンビニ・外食', li(['主食だけで済ませず、サラダ・豆の惣菜・スープを一品加える。', '定食スタイルを選び、丼や麺のときは小鉢を足す。', '栄養成分表示と味付けの濃さを確認する。'], 'good'))}`));

  // ── 12-13 運動 ──
  pages.push(page(doc, assets, 'EXERCISE · ACTION DESIGN', '運動｜現在地と改善の方向', '現在の歩行習慣を評価し、座位時間と種目別の実行状況を記録します。',
    `<div class="g2">${card('既にできていること', li(doc.text.exerciseGood, 'good'))}${card('改善したいこと', li(doc.text.exerciseImprove.length ? doc.text.exerciseImprove : ['時間・種目を具体的に記録する', '無理な強度設定を避け、体調を確認する'], 'warn'))}</div>
    ${[...new Set(EXERCISES.map((e) => e.group))].map((g) => `<div class="strip"><b>${esc(g)}</b><span>${esc(EXERCISES.filter((e) => e.group === g).map((e) => e.name).join('／'))}</span></div>`).join('')}
    ${note(NOTES.exercise)}`, p.exercise));
  pages.push(page(doc, assets, 'EXERCISE · SPECIFIC ACTIVITIES', '運動｜1種目ずつ確認する', 'ウォーキング・筋力運動・日常動作を、実行可能な単位に分けます。',
    `<div class="g2">${EXERCISES.map((e) => `<div class="card ex"><span class="box r"></span><h3>${esc(e.name)}</h3><p>${esc(e.description)}</p></div>`).join('')}</div>
    ${note('実施した種目・回数・時間を記録し、自分に合った運動を続ける参考にしましょう。')}`));

  // ── 14 睡眠 ──
  const sleepFacts = doc.lifestyle.filter((l) => /睡眠|眠|ストレス/.test(l.question));
  if (sleepFacts.length) {
    pages.push(page(doc, assets, 'SLEEP & RECOVERY', '睡眠・ストレス｜質と時間を記録', '良い点を評価しつつ、日々の記録で気づきを増やします。',
      `<div class="tiles">${sleepFacts.slice(0, 3).map((l) => `<div class="tile ok"><span>${esc(l.question)}</span><b class="sm">${esc(l.answer)}</b><small>${esc(jpDate(doc.lifestyleDate))}の問診</small></div>`).join('')}</div>
      <div class="g2">${card('継続したい習慣', li(doc.text.sleepKeep, 'good'))}${card('確認・改善したい習慣', li(doc.text.sleepImprove.length ? doc.text.sleepImprove : ['就寝・起床時刻と朝の休養感を記録', 'ストレッチ、深呼吸、趣味等の休息手段を持つ'], 'warn'))}</div>
      ${note('問診の回答は本人の主観です。診断ではありません。')}`, p.sleep));
  }

  // ── 15 飲酒・喫煙 ──
  const alc = doc.lifestyle.filter((l) => /飲酒|お酒|アルコール|酒/.test(l.question));
  const smk = doc.lifestyle.filter((l) => /喫煙|たばこ|タバコ/.test(l.question));
  if (alc.length || smk.length) {
    pages.push(page(doc, assets, 'LIFESTYLE · ALCOHOL & SMOKING', '飲酒・喫煙｜習慣を可視化', '問診の記録をもとに、まずは実績を把握します。',
      `<div class="g2">${card('問診記録｜飲酒', li(alc.map((l) => `${l.question}：${l.answer}`), 'warn'))}${card('問診記録｜喫煙', li(smk.map((l) => `${l.question}：${l.answer}`), 'good'))}</div>
      <h2>飲酒を「行動」として見える化</h2><div class="g2 checks">${['飲んだ日・飲まなかった日を記録する', '飲酒量を合数などの共通単位で記録する', '水を合わせて飲んだ日を記録する', '受動喫煙を避ける'].map((x) => `<div class="ck"><span class="box"></span>${esc(x)}</div>`).join('')}</div>`, p.alcohol));
  }

  // ── 16 医療相談・健康管理 ──
  pages.push(page(doc, assets, 'HEALTH MANAGEMENT', '医療相談・栄養・健康管理', '検査値の確認、生活習慣の記録、受診時の準備をつなげます。',
    `<div class="g2">${card('健康管理の記録', li(['体重と血圧を同じ条件で記録する', '検査値の測定日と提供元を区別する', '医療機関へ持参する結果票をまとめる'], 'good'))}${card('栄養・水分の確認', li(['食事の水溶性食物繊維（大麦・豆・海藻など）を意識', '一日の飲水量を記録する', '水分制限の指示がある場合はそれを優先する'], 'good'))}</div>
    ${doc.text.findings.length ? `<h2>検査値と対応する行動</h2><div class="rows">${doc.text.findings.filter((c) => c.nextAction.text).map((c) => `<div class="row"><b class="teal">${esc(c.area)}</b><span>${esc(c.nextAction.text.replace(/^次の行動｜/, ''))}</span></div>`).join('')}</div>` : ''}
    <h2>医療機関に持参するもの</h2><div class="g2 checks">${[pd.checkupDate ? `${jpDate(pd.checkupDate)}の健診結果票` : '健診結果票', '飲酒・食事・睡眠・運動の記録', '再検査や相談したい項目のメモ'].map((x) => `<div class="ck"><span class="box"></span>${esc(x)}</div>`).join('')}</div>
    ${note('基準外の数値は医療機関へ確認するための情報です。報告書内のアドバイスは治療方針ではありません。')}`));

  // ── 17-19 チェックシート (空欄固定) ──
  CHECK_SHEETS.forEach((cs) => {
    pages.push(page(doc, assets, 'TRACK YOUR ACTIONS · WEEKLY', cs.title, cs.lead,
      `${checkTable(cs.items)}${cs.memo.length ? `<div class="card memo">${cs.memo.map((m) => `<p>${esc(m)}</p>`).join('')}</div>` : ''}${note(NOTES.checksheet)}`));
  });

  // ── 20 振り返り ──
  const dateNotes: string[] = ['検査結果や生活習慣の記録には、検査日・回答日の異なる情報が含まれています。'];
  if (pd.wellnessAge != null && pd.wellnessAgeTestDate) dateNotes.push(`ウェルネス年齢${fmtNum(pd.wellnessAge)}歳は、${jpDate(pd.wellnessAgeTestDate)}の検査結果に対応する値です。`);
  if (doc.aiPredictionDate || doc.geneticTestDate) dateNotes.push('AI疾病予測と遺伝子検査は、健診とは異なる検査日に得られた結果です。');
  if (doc.lifestyleDate) dateNotes.push(`生活習慣の情報は${jpDate(doc.lifestyleDate)}の回答内容に基づいています。`);
  pages.push(page(doc, assets, 'NEXT STEPS · EVIDENCE & REVIEW', '4週間の振り返り・確認事項', '行動の見える化と、次回の検査・生活習慣の確認につなげます。',
    `<div class="g2">${card('1か月の振り返り', li(['よい習慣は、続けられた回数を確認', '未実行の行動は、難しかった理由を確認', '医療相談の要否と次回検査日を記録'], 'good'))}${card('次回の確認', li(['気になった検査値', '健診の検査日・機関と測定条件', '行動記録と自己評価を照合'], 'good'))}</div>
    <div class="g2">${card('続けられたこと', '<div class="lines"></div>')}${card('来月に改善したいこと', '<div class="lines"></div>')}</div>
    <h2>検査結果を振り返るときの注意点</h2><ol class="nlist">${dateNotes.map((n) => `<li>${esc(n)}</li>`).join('')}</ol>
    ${doc.draft ? note(NOTES.usage, 'warm') : ''}${note(NOTES.disclaimer)}`));

  // ── 21 参考資料 ──
  if (doc.references.length) {
    pages.push(`<section class="page">${header(doc, assets)}<h1>参考資料</h1>
      <ol class="refs">${doc.references.map((r) => `<li>${r.url && /^https?:\/\//.test(r.url) ? `<a href="${attr(r.url)}">${esc(r.title)}</a>` : esc(r.title)}</li>`).join('')}</ol></section>`);
  }

  const footer = `Welltect | 健康づくりのための参考情報${doc.draft ? '（試作版・医学的内容確認前）' : ''}`;
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>AI疾病予防報告書</title>
<style>${CSS.replace('__FOOTER__', footer.replace(/["\\]/g, ''))}</style></head><body>${pages.join('\n')}</body></html>`;
}


const CSS = `
@page { size: A4; margin: 14mm 12mm 14mm; background: #f5f3ee;
  @bottom-left { content: "__FOOTER__"; font-size: 7.5pt; color: #8a8f8f; }
  @bottom-right { content: counter(page, decimal-leading-zero) " / " counter(pages, decimal-leading-zero); font-size: 7.5pt; color: #8a8f8f; } }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #f5f3ee; color: #1d2b33; font-family: "BIZ UDGothic","Hiragino Sans","Noto Sans CJK JP","Noto Sans JP",sans-serif; font-size: 9.5pt; line-height: 1.6; }
.page { break-after: page; padding: 0 2mm; }
.page:last-child { break-after: auto; }
h1, h2, .ttl, .big { font-family: "Noto Serif CJK JP","Noto Serif JP","Hiragino Mincho ProN","Yu Mincho",serif; color: #12303d; }
h1 { font-size: 22pt; margin: 2mm 0 1mm; } h2 { font-size: 13pt; margin: 4.5mm 0 2.5mm; } h3 { font-size: 10.5pt; margin: 0 0 2mm; padding-bottom: 2mm; border-bottom: 1px solid #e6e3dc; }
.ph { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1px solid #ddd8ce; padding-bottom: 3mm; margin-bottom: 5mm; }
.ph-r { text-align: right; } .ph-r b { display: block; font-size: 10.5pt; } .ph-r span { font-size: 7.5pt; color: #7d8585; }
.logos { display: flex; align-items: flex-end; gap: 6mm; } .lg1 { height: 13mm; } .lg1.big { height: 16mm; } .lg2 { height: 7mm; }
.eyebrow { color: #a8835a; letter-spacing: .12em; font-size: 7.5pt; font-weight: 700; margin: 4mm 0 0; }
.lead { color: #5d6668; margin: 0 0 4mm; }
.card { background: #fff; border: 1px solid #e3dfd6; border-radius: 12px; padding: 4mm 4.5mm; break-inside: avoid; }
.g2 { display: grid; grid-template-columns: 1fr 1fr; gap: 3.5mm; margin-bottom: 3.5mm; } .g3 { display: grid; grid-template-columns: repeat(3,1fr); gap: 3mm; }
.dots { list-style: none; padding: 0; margin: 0; } .dots li { position: relative; padding-left: 4.5mm; margin: 1.5mm 0; }
.dots li::before { content: ""; position: absolute; left: 0; top: 1.9mm; width: 2.2mm; height: 2.2mm; border-radius: 50%; background: #2a7c80; }
.dots.warn li::before { background: #a8835a; }
.note { background: #eef2f1; border-left: 3px solid #2a7c80; border-radius: 0 8px 8px 0; padding: 3mm 4mm; color: #4f5a5c; font-size: 8.5pt; margin: 3.5mm 0; break-inside: avoid; }
.note.warm { background: #fbf4ea; border-left-color: #a8835a; } .note.strong { font-size: 9.5pt; color: #1d2b33; }
.muted { color: #7d8585; font-size: 8.5pt; } .fine { color: #7d8585; font-size: 7.5pt; margin-top: 4mm; }
.photo { height: 26mm; border-radius: 10px; background-size: cover; background-position: center; margin: 0 0 4mm 40%; }
.cover-top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #ddd8ce; padding-bottom: 3mm; }
.brandline { color: #2a7c80; letter-spacing: .1em; font-size: 8pt; font-weight: 700; }
.ttl { font-size: 24pt; margin: 4mm 0 0; } .sub { color: #2a7c80; font-size: 7.5pt; margin: 0; letter-spacing: .05em; }
.name { font-weight: 700; font-size: 12pt; margin: 4mm 0 0; } .sub2 { color: #7d8585; font-size: 8pt; margin: 0 0 4mm; border-bottom: 1px solid #ddd8ce; padding-bottom: 4mm; }
.band { display: flex; align-items: baseline; gap: 3mm; background: linear-gradient(100deg,#12303d,#2a7c80); color: #fff; border-radius: 14px; padding: 6mm 7mm; }
.band b { font-size: 30pt; font-family: "Noto Serif CJK JP",serif; } .band-r { margin-left: auto; text-align: right; font-size: 8pt; }
.big { font-size: 22pt; margin: 1mm 0 2mm; } .big em { font-style: normal; color: #a8835a; font-size: 30pt; }
.acts { display: grid; grid-template-columns: 1fr 1fr; gap: 3.5mm; }
.act { display: flex; background: #fff; border: 1px solid #e3dfd6; border-radius: 12px; overflow: hidden; min-height: 30mm; break-inside: avoid; } .act.wide { grid-column: 1 / -1; }
.act-photo { width: 28mm; background-size: cover; background-position: center; flex: none; }
.act-b { padding: 4mm; position: relative; } .act-b h3 { border: 0; padding: 0; margin: 0 0 1.5mm 10mm; } .act-b p { margin: 0 0 1.5mm; font-size: 8.5pt; }
.num { position: absolute; left: 3mm; top: 3mm; width: 8mm; height: 8mm; border-radius: 50%; background: #2a7c80; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 7pt; font-family: serif; }
.track { display: block; } .act-b .track, p.track { color: #2a7c80; font-weight: 700; border-top: 1px solid #ece9e2; padding-top: 1.5mm; }
.tiles { display: grid; grid-template-columns: repeat(4,1fr); gap: 3mm; margin-bottom: 4mm; }
.tile { background: #fff; border: 1px solid #e3dfd6; border-top: 3px solid #a8835a; border-radius: 10px; padding: 3mm; } .tile.ok { border-top-color: #2a7c80; }
.tile span { display: block; font-size: 8pt; color: #5d6668; } .tile b { font-size: 18pt; font-family: "Noto Serif CJK JP",serif; } .tile b.sm { font-size: 13pt; } .tile small { display: block; color: #7d8585; font-size: 7.5pt; }
.bars { padding: 5mm; } .bar-row { display: grid; grid-template-columns: 30mm 1fr 18mm; align-items: center; gap: 3mm; }
.bl { font-weight: 700; font-size: 9pt; } .bv { text-align: right; font-weight: 700; }
span.track { height: 5mm; background: #e4ecea; border-radius: 6px; overflow: hidden; } span.track.sm { height: 4mm; }
.fill { display: block; height: 100%; background: linear-gradient(90deg,#2a7c80,#a8835a); border-radius: 6px; }
.bar-sub { margin: 1mm 0 3mm 33mm; font-size: 7.5pt; color: #7d8585; }
.find { position: relative; } .badge { position: absolute; right: 4mm; top: 4mm; background: #a8835a; color: #fff; border-radius: 10px; padding: .5mm 3mm; font-size: 7.5pt; }
.fv { font-weight: 700; font-size: 10.5pt; margin: 0; } .next { background: #eef2f1; border-radius: 6px; padding: 2mm 3mm; margin: 2mm 0 0; font-size: 8.5pt; }
.trend .tr { display: grid; grid-template-columns: 20mm 1fr 22mm; gap: 2mm; align-items: center; margin: 2mm 0; } .trend b { text-align: right; }
.rows .row { display: grid; grid-template-columns: 10mm 22mm 1fr; gap: 3mm; background: #fff; border: 1px solid #e3dfd6; border-radius: 8px; padding: 2.2mm 3mm; margin-bottom: 1.6mm; }
.rows .row:has(> b.teal:first-child) { grid-template-columns: 22mm 1fr; }
.rn { color: #a8835a; font-weight: 700; } .teal { color: #2a7c80; }
.menus .menu { display: grid; grid-template-columns: 28mm 1fr; background: #fff; border: 1px solid #e3dfd6; border-radius: 10px; padding: 3mm 4mm; margin-bottom: 2.2mm; break-inside: avoid; }
.menu .cat { color: #2a7c80; font-weight: 700; font-size: 8pt; } .menu p { margin: .8mm 0 0; font-size: 8.5pt; }
.w4 { display: grid; grid-template-columns: 18mm 1fr; background: #fff; border: 1px solid #e3dfd6; border-radius: 10px; overflow: hidden; margin-bottom: 3mm; }
.w4 > span { background: #e6f0ef; color: #2a7c80; font-weight: 700; font-size: 13pt; display: flex; align-items: center; justify-content: center; } .w4 div { padding: 3mm 4mm; } .w4 p { margin: 1mm 0 0; }
.weeks .wk { background: #fff; border-left: 3px solid #a8835a; border-radius: 6px; padding: 2.5mm 4mm; } .wk b { display: block; color: #2a7c80; }
.strip { background: #fff; border-left: 3px solid #2a7c80; padding: 2.5mm 4mm; margin-bottom: 2mm; } .strip b { display: block; }
.ex { position: relative; } .ex p { font-size: 8.5pt; margin: 0; } .ex h3 { border: 0; }
.box { display: inline-block; width: 3.6mm; height: 3.6mm; border: 1px solid #9aa3a3; border-radius: 2px; vertical-align: middle; } .box.r { position: absolute; right: 4mm; top: 4mm; }
.checks .ck { background: #fff; border: 1px solid #e3dfd6; border-radius: 8px; padding: 2.5mm 3mm; } .ck .box { margin-right: 2mm; }
table.check { width: 100%; border-collapse: collapse; background: #fff; border-radius: 10px; overflow: hidden; }
table.check th { background: #12303d; color: #fff; padding: 2.5mm; font-size: 8.5pt; } table.check td { border-bottom: 1px solid #ece9e2; padding: 2.5mm; text-align: center; } table.check td:first-child { text-align: left; }
thead { display: table-header-group; } tr { break-inside: avoid; }
.memo p { margin: 2mm 0; } .lines { height: 14mm; background: repeating-linear-gradient(transparent 0 6.5mm,#c9c5bc 6.5mm 6.8mm); }
.nlist { background: #fff; padding: 2mm 4mm 2mm 9mm; border-radius: 6px; } .nlist li { padding: 1.5mm 0; border-bottom: 1px solid #ece9e2; }
.refs { padding-left: 8mm; } .refs li { padding: 2.5mm 0; border-bottom: 1px solid #e3dfd6; } .refs a { color: #1d2b33; text-decoration: none; }
`;
