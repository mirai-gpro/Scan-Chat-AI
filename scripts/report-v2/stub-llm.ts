/**
 * **試験専用の LLM スタブ** (scripts/ にだけ置く。src からは import しない)。
 *
 * 本物の LLM の代わりに、入力 JSON から原稿 JSON を返す。目的は**経路の検証**
 * (生成 → 検証 → 再編集 → 監査 → 状態) と紙面の組版確認で、文章の品質は検証しない。
 * モデル名は必ず `stub:` で始まり、紙面には「検証用スタブ原稿 (LLM 未接続)」の帯が出る。
 * **これを本番の文章生成に使ってはいけない** (発注者指示: 文章は LLM 専任)。
 */
import type { LlmTransport } from '../../src/lib/report-v2/llm';

export type StubMode =
  | 'ok' | 'no_response' | 'unparsable'
  | 'fabricate_then_fix' | 'fabricate_always'
  | 'missing_chapter' | 'unknown_evidence' | 'semantic_mismatch'
  | 'audit_flags' | 'audit_once' | 'audit_unavailable'
  | 'quality_once' | 'coverage_then_fix' | 'revise_unparsable_once' | 'preamble';

type InFact = {
  fact_id: string; domain: string; item: string; value: number | string; unit: string | null;
  range_vs_reference: 'high' | 'low' | 'in' | null; is_current_checkup: boolean; test_date: string | null;
  attrs: Record<string, unknown> | null;
};
type In = { facts: InFact[]; elith_sections: { evidence_id: string }[]; trends: { item: string; points: { fact_id: string }[] }[];
  chapter_briefs?: { chapters: { chapter: string; must_cover: { any_of: string[] }[] }[] } };

const jp = (iso: string | null) => { if (!iso) return ''; const [y, m, d] = iso.split('-').map(Number); return `${y}年${m}月${d}日`; };

export function stubManuscript(input: In, opt: { fabricate?: boolean; missing?: boolean; unknown?: boolean; mismatch?: boolean; skipCoverage?: boolean } = {}) {
  const F = input.facts;
  const el = input.elith_sections[0]?.evidence_id ?? F[0]?.fact_id;
  const T = (text: string, ids: (string | undefined)[]) => ({ text, evidence_ids: ids.filter((x): x is string => !!x) });
  const val = (f: InFact) => `${f.value}${f.unit ? f.unit : ''}`;
  const cur = F.filter((f) => f.domain === 'lab' && f.is_current_checkup);
  const att = cur.filter((f) => f.range_vs_reference === 'high' || f.range_vs_reference === 'low');
  const good = cur.filter((f) => f.range_vs_reference === 'in');
  const ls = (re: RegExp) => F.filter((f) => f.domain === 'lifestyle' && re.test(f.item));
  const sleep = ls(/睡眠/); const alc = ls(/飲酒/); const smk = ls(/喫煙/); const walk = ls(/ウォーキング|運動/); const veg = ls(/野菜|海藻/);
  const ai = F.filter((f) => f.domain === 'ai_prediction').sort((a, b) => Number(b.value) - Number(a.value));
  const gn = F.filter((f) => f.domain === 'genetic').sort((a, b) => Number(b.value) - Number(a.value));
  const id = (fs: InFact[]) => fs[0]?.fact_id ?? el;
  const ck = att[0]?.test_date ?? cur[0]?.test_date ?? null;

  const improvements = att.slice(0, 4).map((f) => T(`${f.item}は${val(f)}で、検査票の基準範囲から外れています。`, [f.fact_id]));
  if (opt.fabricate && att[0]) improvements[0] = T(`${att[0].item}は250${att[0].unit ?? ''}でした。`, [att[0].fact_id]);
  if (opt.mismatch && att[0]) improvements[0] = T(`${att[0].item}は${val(att[0])}で、基準範囲内でした。`, [att[0].fact_id]);

  const actions = [
    { theme: 'diet', title: T('主食・主菜・副菜をそろえる', [id(veg)]), description: T('毎食、野菜や海藻の副菜を一品そえて、組み合わせを整えます。', [id(veg)]), tracking: T('そろえた食事の回数', [id(veg)]) },
    { theme: 'exercise', title: T('歩く習慣を続ける', [id(walk)]), description: T(`ウォーキング（${walk[0] ? walk[0].value : ''}）を続け、座りっぱなしの時間を区切ります。`, [id(walk)]), tracking: T('歩いた日', [id(walk)]) },
    { theme: 'sleep', title: T('睡眠時間を確かめる', [id(sleep)]), description: T('就寝・起床の時刻と、朝の休養感を書きとめます。', [id(sleep)]), tracking: T('睡眠時間と休養感', [id(sleep)]) },
    { theme: 'alcohol', title: T('飲酒を見える化する', [id(alc)]), description: T('飲んだ日と量を記録し、飲まない日をつくれたかを振り返ります。', [id(alc)]), tracking: T('飲酒日と量', [id(alc)]) },
    { theme: 'checkup', title: T('結果票を持って相談する', att.map((f) => f.fact_id)), description: T(`${att.slice(0, 3).map((f) => f.item).join('・')}について、結果票を持参して医療機関で確認します。`, att.map((f) => f.fact_id)), tracking: T('相談したい項目のメモ', att.map((f) => f.fact_id)) },
  ];
  if (opt.missing) actions.length = 3;

  const m = {
    actions,
    actionsIntro: T('続けたい習慣はそのままに、確かめたい検査値は記録と相談で見える形にしましょう。', [id(cur)]),
    summary: {
      lead: T(`${jp(ck)}の健診結果と生活習慣の回答から、続けたい点と確かめたい点をまとめました。`, [id(cur)]),
      strengths: good.slice(0, 3).map((f) => T(`${f.item}は${val(f)}で、検査票の基準範囲内です。`, [f.fact_id])),
      improvements,
      priority: T('結果票を持参して医療機関に相談し、毎日の食事・歩行・飲酒・睡眠を記録します。', att.map((f) => f.fact_id)),
    },
    diet: {
      lead: T('野菜や海藻を食べる習慣を土台に、組み合わせを整えます。', [id(veg)]),
      focus: att.slice(0, 3).map((f) => T(`${f.item}（${val(f)}）を意識した食事の組み立て`, [f.fact_id])),
      good: veg.map((f) => T(`${f.item}：${f.value}`, [f.fact_id])),
      staple: T('白米に大麦などを組み合わせ、量を確かめます。', [el]),
      main: T('魚・大豆製品・脂身の少ない肉を中心に選びます。', [el]),
      side: T('野菜・きのこ・海藻の副菜と汁物で、水分も補います。', [id(veg)]),
      weekly: ['副菜を一品足す', '主食・主菜・副菜をそろえる', '大豆製品を取り入れる', '続けやすい献立を選ぶ'].map((x) => T(x, [el])),
      foodChoices: [['主食', '大麦やオート麦を組み合わせます。'], ['主菜', '魚と大豆製品を交互に選びます。'], ['副菜', '野菜・海藻・きのこを組み合わせます。'], ['飲み物', '水やお茶をこまめに取ります。'], ['調理法', 'だしや香辛料を使い、味付けを控えめにします。']]
        .map(([c, t]) => ({ category: T(c, [el]), text: T(t, [el]) })),
      menus: [['和定食', '焼き魚の和定食', '魚と青菜、根菜、みそ汁をそろえた献立です。'], ['和定食', '鶏肉と根菜の和定食', '鶏肉に大根やキャベツを合わせます。'], ['洋定食', '魚とサラダの洋定食', '白身魚に生野菜を添えた一皿です。'], ['丼物', '魚と野菜の丼', '魚と青菜を合わせた丼です。'], ['麺類', '鶏肉と野菜のうどん', '鶏肉と白菜、ねぎをだしで仕上げます。'], ['中華', '豆腐と野菜の炒め物', '豆腐と青菜、きのこを炒めます。'], ['サラダ', '海藻と野菜のサラダ', 'わかめと生野菜を酢で和えます。'], ['汁物', '豆と野菜のスープ', '大豆とトマト、キャベツを煮込みます。'], ['豆料理', '豆とひじきの副菜', '大豆とひじき、れんこんをだしで煮ます。'], ['軽食', '卵と野菜のサンドイッチ', '卵ときゅうり、トマトをはさみます。']]
        .map(([c, n, d]) => ({ category: T(c, [el]), name: T(n, [el]), description: T(d, [el]) })),
      fourWeek: ['今の食習慣を土台に、副菜を一品足すことから始めます。', '主食・主菜・副菜がそろったメニューを選びます。', '大豆製品や異なる種類の野菜を取り入れます。', '続けやすかった献立と習慣を振り返って選びます。'].map((x) => T(x, [el])),
      convenience: ['主食だけで済ませず、サラダや豆の惣菜を一品加えます。', '定食を選び、丼や麺のときは小鉢を足します。'].map((x) => T(x, [el])),
      foodKeep: ['野菜を毎食取り入れています。', '魚と大豆製品を選んでいます。', '甘い飲み物を控えています。'].map((x) => T(x, [el])),
      foodTry: ['主食に雑穀を混ぜます。', '汁物の味付けを薄くします。', '間食は無糖のものにします。'].map((x) => T(x, [el])),
      fourWeekChecks: ['主食と副菜をそろえた', '魚や大豆の主菜を選んだ', '外食で小鉢を足した'].map((x) => T(x, [el])),
    },
    findings: att.length ? [{ area: T('今回の健診で確かめたい値', att.map((f) => f.fact_id)), factIds: att.map((f) => f.fact_id),
      explanation: T(`${jp(ck)}の健診で、${att.map((f) => f.item).join('・')}が検査票の基準範囲から外れていました。`, att.map((f) => f.fact_id)),
      nextAction: T('結果票を持参し、経過の確認について医師に相談します。', att.map((f) => f.fact_id)) }] : [],
    aiPrediction: ai.length ? { commentary: T(`${jp(ai[0].test_date)}のAI疾病予測では、${ai[0].item}の10年発症率が${ai[0].value}%で最も高く示されています。`, [ai[0].fact_id]) } : null,
    genetic: gn.length ? { commentary: T(`${jp(gn[0].test_date)}の遺伝子検査では、${gn[0].item}の倍率が${gn[0].value}倍と示されています。`, [gn[0].fact_id]) } : null,
    trends: { commentary: input.trends.slice(0, 2).map((t) => T(`${t.item}は${t.points.length}回分の記録を日付順に並べています。`, t.points.map((x) => x.fact_id))) },
    exercise: {
      lead: T('今の歩く習慣を評価し、続けやすい形で記録します。', [id(walk)]),
      good: [...walk.map((f) => T(`${f.item}：${f.value}`, [f.fact_id])), T('歩く習慣を続けています。', [id(walk)]), T('日常の移動で体を動かしています。', [id(walk)])].slice(0, 3),
      improve: [T('座りっぱなしの時間を区切ります。', [id(walk)]), T('筋力を保つ運動を足します。', [id(walk)]), T('運動した日を記録します。', [id(walk)])],
      activities: [['有酸素運動', 'ウォーキング', '会話できるくらいの速さで歩きます。'], ['有酸素運動', '速歩', '体調に合わせて少しずつ速さを上げます。'], ['筋力を保つ運動', '椅子からの立ち座り', '安定した椅子でゆっくり行います。'], ['筋力を保つ運動', 'かかと上げ', '支えにつかまって行います。'], ['日常活動', '家事で体を動かす', 'できる家事から取り入れます。'], ['日常活動', '短いストレッチ', '反動をつけずにゆっくり伸ばします。']]
        .map(([g, n, d]) => ({ group: T(g, [id(walk)]), name: T(n, [id(walk)]), description: T(d, [id(walk)]) })),
    },
    sleep: {
      lead: T('睡眠の質の良さを生かしつつ、時間を記録します。', [id(sleep)]),
      keep: sleep.filter((f) => /質/.test(f.item)).map((f) => T(`${f.item}：${f.value}`, [f.fact_id])),
      improve: sleep.filter((f) => /時間/.test(f.item)).map((f) => T(`${f.item}（${f.value}）を記録して振り返ります。`, [f.fact_id])),
      actions: ['就寝時刻を記録する', '起床時刻を記録する', '朝の休養感を記録する', '寝る前の過ごし方を記録する'].map((x) => T(x, [id(sleep)])),
    },
    alcoholSmoking: {
      commentary: T(`問診では飲酒は「${alc[0]?.value ?? ''}」、喫煙は「${smk[0]?.value ?? ''}」と回答されています。`, [id(alc), id(smk)]),
      actions: ['飲んだ日と飲まなかった日を記録する', '飲む量を共通の単位で記録する', '受動喫煙を避ける'].map((x) => T(x, [id(alc)])),
    },
    healthManagement: {
      records: ['体重と血圧を同じ条件で記録する', '検査値の測定日を区別して控える'].map((x) => T(x, [id(cur)])),
      nutrition: ['大麦・豆・海藻などを意識して取り入れる', '一日の飲水量を記録する'].map((x) => T(x, [el])),
      bring: [T(`${jp(ck)}の健診結果票`, [id(cur)]), T('食事・運動・飲酒・睡眠の記録', [el])],
    },
    checkSheets: {
      diet: ['主食・主菜・副菜をそろえた', '魚を選んだ', '大豆製品を取り入れた', '野菜・海藻を取り入れた', '食事を記録した', '汁物を薄味にした', '間食を控えた', '水分をとった'].map((x) => T(x, [id(veg)])),
      exercise: ['ウォーキング', '速歩', '椅子からの立ち座り', 'かかと上げ', '短いストレッチ'].map((x) => T(x, [id(walk)])),
      lifestyle: ['就寝時刻を記録', '起床時刻を記録', '飲酒した日と量を記録', '飲まない日を記録', '血圧・体重を記録', '休養感を記録', '寝る前の過ごし方を記録'].map((x) => T(x, [id(sleep), id(alc)])),
    },
    review: {
      reflection: ['続けられた回数を確かめる', '難しかった行動の理由を確かめる'].map((x) => T(x, [el])),
      nextChecks: att.slice(0, 2).map((f) => T(`${f.item}の次回の値`, [f.fact_id])),
      dateNotes: [cur[0] && T(`健診の値は${jp(cur[0].test_date)}の検査結果です。`, [cur[0].fact_id]), sleep[0] && T(`生活習慣は${jp(sleep[0].test_date)}の回答です。`, [sleep[0].fact_id])].filter(Boolean),
    },
  };
  // Validation fixture matches the reference's exact item counts.
  // Stub-only repeated items are not part of production text generation.
  m.diet.menus.push(...m.diet.menus.slice(0, 8));
  m.exercise.activities.push(...m.exercise.activities.slice(0, 5));
  // 見本の情報密度の下限 (validate.ts DENSITY) を満たす長さにする (スタブだけの補足文)。
  const pad = (t: { text: string }, add: string) => { t.text += add; };
  m.diet.menus.forEach((x) => pad(x.description, '主食・主菜・副菜をそろえる日の参考にし、作った日は記録しておきましょう。'));
  m.exercise.activities.forEach((x) => pad(x.description, 'その日の体調に合わせて無理のない範囲で続け、行った日はチェック欄に記録しておきましょう。'));
  m.diet.fourWeek.forEach((x) => pad(x, 'できたことと難しかったことを週末に振り返り、翌週も続けたい工夫を一つ選んで記録しておきましょう。無理なく続けやすいことを何よりも優先してください。'));
  // プログラムが選んだ章ごとの必須項目 (chapter_briefs) を、その章の先頭の文の根拠に入れる
  // (スタブは文章を評価しない。網羅性の検査を経路として通すため)。
  const head: Record<string, { evidence_ids: string[] } | undefined> = {
    summary: m.summary.lead, findings: m.findings[0]?.explanation, trends: m.trends.commentary[0], diet: m.diet.lead,
    exercise: m.exercise.lead, sleep: m.sleep.lead, alcoholSmoking: m.alcoholSmoking.commentary,
    aiPrediction: m.aiPrediction?.commentary, genetic: m.genetic?.commentary,
  };
  for (const ch of opt.skipCoverage ? [] : input.chapter_briefs?.chapters ?? []) {
    const t = head[ch.chapter];
    if (!t) continue;
    for (const r of ch.must_cover) if (r.any_of[0] && !r.any_of.some((x) => t.evidence_ids.includes(x))) t.evidence_ids.push(r.any_of[0]);
  }
  if (opt.unknown) m.summary.lead.evidence_ids = ['zz-999'];
  return m;
}

/** モードつきスタブ。`calls` で呼ばれた用途を数える。 */
export function stubTransport(mode: StubMode = 'ok'): LlmTransport & { calls: string[] } {
  const calls: string[] = [];
  let audits = 0;
  let revises = 0;
  return {
    model: `stub:${mode}`,
    calls,
    async generate(_system: string, user: string) {
      const u = JSON.parse(user) as { task: string; input: In };
      calls.push(u.task);
      if (mode === 'no_response') throw new Error('timeout (stub)');
      if (mode === 'unparsable') return 'not json';
      if (u.task.startsWith('visual_')) return JSON.stringify(stubVisualPlan(u.input as unknown as VisIn));
      if (u.task === 'select_elith') return JSON.stringify(stubSelection(u as unknown as SelIn));
      if (u.task === 'audit') {
        audits++;
        if (mode === 'audit_unavailable') throw new Error('503 (stub)');
        if (mode === 'audit_flags' || (mode === 'audit_once' && audits === 1)) {
          return JSON.stringify({ issues: [{ path: 'summary.lead', code: 'contradiction', message: '（スタブ）監査で矛盾を指摘' }] });
        }
        if (mode === 'quality_once' && audits === 1) {
          return JSON.stringify({ issues: [], quality: { chapters: [{ chapter: 'diet', specificity: 2, linkage: 2, clarity: 4, naturalness: 3, comment: '（スタブ）' }],
            findings: [{ path: 'diet.lead', code: 'generic', severity: 'major', message: '（スタブ）一般論' }, { path: 'sleep.lead', code: 'unnatural', severity: 'minor', message: '（スタブ）' }] } });
        }
        return JSON.stringify({ issues: [], quality: { chapters: [{ chapter: 'summary', specificity: 4, linkage: 4, clarity: 4, naturalness: 4, comment: '（スタブ）' }], findings: [] } });
      }
      const revise = u.task === 'revise';
      if (revise) revises++;
      if (mode === 'revise_unparsable_once' && revise && revises === 1) return 'not json';
      const body = JSON.stringify(stubManuscript(u.input, {
        fabricate: mode === 'fabricate_always' || (mode === 'fabricate_then_fix' && !revise),
        missing: mode === 'missing_chapter',
        unknown: mode === 'unknown_evidence',
        skipCoverage: (mode === 'coverage_then_fix' || mode === 'revise_unparsable_once') && !revise,
        mismatch: mode === 'semantic_mismatch',
      }));
      return mode === 'preamble' ? 'Here is the JSON:\n```json\n' + body + '\n```\nDone.' : body;
    },
  };
}

type VisCand = { fact_id: string; label: string; value: number; ref_low: number | null; ref_high: number | null };
type VisIn = { image_slots: string[]; chart_candidates: Record<string, { allowed_types: string[]; facts: VisCand[] }> };

/** 写真・グラフの設計のスタブ (経路と組版の確認用。デザインの質は検証しない)。 */
export function stubVisualPlan(input: VisIn) {
  const out = (c: VisCand) => (c.ref_high != null && c.value > c.ref_high) || (c.ref_low != null && c.value < c.ref_low);
  return {
    images: input.image_slots.map((slot) => ({ slot, prompt: `stub illustration for ${slot}` })),
    charts: Object.entries(input.chart_candidates).map(([key, v]) => {
      const [slot, series] = [key.split(':')[0], key.split(':').slice(1).join(':')];
      const facts = slot === 'trend' ? v.facts
        : slot === 'health_index' ? [...v.facts].sort((a, b) => Number(out(b)) - Number(out(a))).slice(0, 6)
        : [...v.facts].sort((a, b) => b.value - a.value).slice(0, 5);
      return { slot, series, type: v.allowed_types[0], title: `（スタブ）${series || slot}`, caption: '',
        items: facts.map((f) => ({ fact_id: f.fact_id, label: f.label, value: f.value })), highlight_fact_ids: facts.slice(0, 1).map((f) => f.fact_id) };
    }),
  };
}

/** 画像生成のスタブ (単色の JPEG)。 */
export function stubImageClient() {
  const colors = ['#cfe3df', '#e8dccb', '#d9e6ec', '#efe4d2', '#dbe8d6'];
  let n = 0;
  return {
    async generate(_prompt: string, aspect: '4:3' | '1:1' | '16:9') {
      const sharp = (await import('sharp')).default;
      const [w, h] = aspect === '1:1' ? [512, 512] : aspect === '4:3' ? [640, 480] : [800, 450];
      const bytes = await sharp({ create: { width: w, height: h, channels: 3, background: colors[n++ % colors.length] } }).jpeg().toBuffer();
      return { bytes: new Uint8Array(bytes), mime: 'image/jpeg', model: 'stub-image', api: 'interactions' as const };
    },
  };
}

type SelIn = { sentences: { id: string; chapter: string; heading: string; text: string }[]; cover_groups: { group: string }[]; finding_cards: { card: string }[] };

/**
 * Elith 原文の文番号選択のスタブ (2026-12-10)。決定論で、経路と組版の確認だけに使う (選び方の質は検証しない)。
 * わざと原稿に無い番号を 1 つ混ぜる (照合で捨てられることの確認)。
 */
export function stubSelection(input: SelIn) {
  const of = (ch: string) => input.sentences.filter((x) => x.chapter === ch);
  const pick = (ch: string, i: number) => (of(ch)[i] ? [of(ch)[i].id] : []);
  const heads = new Map<string, string>();
  for (const x of input.sentences) if (!heads.has(`${x.chapter}|${x.heading}`)) heads.set(`${x.chapter}|${x.heading}`, x.id);
  const mv = of('medical_visit')[0]?.id ?? null;
  const themes = ['diet', 'exercise', 'sleep', 'alcohol', 'checkup'];
  return {
    slots: { dietGood: pick('diet', 0), foodHave: [], foodTry: pick('diet', 1), exGood: pick('exercise', 0), exImprove: pick('exercise', 1),
      sleepKeep: pick('sleep', 0), sleepImprove: [...pick('abstract', 2), 'zz:999:0'],
      // 総評だけから選べる欄。別の章の文 (食事) を 1 つ混ぜる = 照合で捨てられることの確認
      summaryKeep: [...pick('summary', 0), ...pick('diet', 2)], summaryCheck: pick('summary', 1) },
    emphasis: [...heads.values()],
    coverThemes: input.cover_groups.map((g, i) => ({ group: g.group, theme: themes[i] ?? null })),
    nextActions: input.finding_cards.map((c) => ({ card: c.card, sentence: mv })),
  };
}
