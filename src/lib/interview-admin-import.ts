/**
 * 管理者が **送り先の診断ユーザーID を指定して** AI問診の回答を Elith 納品元へ書き出すための検査。
 *
 * 【なぜ要るか (2026-12-05・発注者指示)】
 *   紙の問診票 (共通問診表 = Microsoft Forms の回答を印刷したもの) しか無い人を、
 *   アプリの AI問診と同じ `LifestyleQuestionnaireData` として Elith へ渡したい。
 *   トランスコスモス 10 名のときは wellfort-site の中継から `/api/interview/export` へ
 *   `clientId` を付けて送っていたが、2026-09-30 (§19.4) 以降その API は
 *   **ログイン中の本人の uid にしか書かない** (`body.clientId` は捨てる)。
 *   中継にはログインした人が居ないので、**送り先を指定して書く口が無くなっていた**。
 *   → 本人経路はそのまま残し、**Bearer `ADMIN_API_KEY` の管理者専用の口**を別に置く。
 *
 * 【このモジュールがすること = 回答の形の検査だけ】
 *   `/api/interview/export` は値を選択肢と照合しない (アプリの engine が正しい値しか作らないため)。
 *   管理者の口は engine を通らないので、**engine が保証していたものをここで代わりに見る**
 *   (トランスコスモス仕様 `docs/lab/transcos_10nin_v4_spec.md` §5.1 / §5.3 と同じ考え方)。
 *
 *   - 設問 id は production の定義 (`QUESTIONS`) にあるものだけ。知らない id は止める
 *   - 分岐は production の `resolvePath()` で判定する。**出ない設問に回答があれば止める**
 *     (engine なら絶対に作らない組み合わせ。例: 吸ったことはない のに 喫煙本数)
 *   - 値の型は engine が書く形に揃える (multi/list(multi) = string[] / その他 = string)。
 *     スライダーは engine と同じ `"7 / 10"` (live-controller.ts の `submitAnswer`)
 *   - matrix は `formatMatrix()` の形 `行：列 / 行：列` で、行と列が定義にあること
 *   - **選択肢に無い自由記述は止めない** — トランスコスモスの裁定 Q8 / Q9 と同じで、
 *     「コーヒー約3杯」「120g」のような原文を**そのまま渡す**。推測で選択肢へ寄せない。
 *     ただし画面で人が確認できるよう `offOption` に列挙する
 *   - 回答の無い設問 (分岐上は出るもの) は止めずに `missing` に列挙する
 *
 *   **LLM・部分一致・意味推定は使わない。** 決定論の検査だけ。
 */

import {
  QUESTIONS,
  resolvePath,
  type AnswerValue,
  type QuestionDef,
} from '../scripts/chat/interview-script';

export interface ImportProblem {
  id: string | null;
  reason: string;
}

export interface ImportCheck {
  ok: boolean;
  /** 1 件でもあれば書かない (fail-closed) */
  problems: ImportProblem[];
  /** engine が書く形へ揃えた回答 (ok のときだけ使う) */
  answers: Record<string, AnswerValue>;
  /** 分岐上は出るが回答が無い設問 (止めない) */
  missing: string[];
  /** 選択肢に無い値をそのまま渡すもの (止めない・人が確認する) */
  offOption: { id: string; value: string }[];
  /**
   * アプリでは 1 つしか選べない設問に、紙では複数の回答があったもの (止めない・人が確認する)。
   * 例: E-TYPE (主な運動の種類)。共通問診表 (Forms) は複数選択できる。
   * **1 件に落とさない** (トランスコスモス仕様 §5.3 #8)。
   */
  multiOnSingle: string[];
}

/** 選択式の設問が持つ選択肢のラベル (無ければ自由記述) */
function optionLabels(q: QuestionDef): string[] {
  const src = (q.chips ?? q.list_options ?? q.multi_options ?? []) as Array<{ label: string } | string>;
  return src.map((o) => (typeof o === 'string' ? o : o.label));
}

function isMultiQuestion(q: QuestionDef): boolean {
  return q.answer_kind === 'multi' || (q.answer_kind === 'list' && !!q.multi);
}

const SLIDER_RE = /^(\d{1,2}) \/ (\d{1,2})$/;

export function checkImportAnswers(raw: unknown): ImportCheck {
  const problems: ImportProblem[] = [];
  const answers: Record<string, AnswerValue> = {};
  const offOption: { id: string; value: string }[] = [];
  const multiOnSingle: string[] = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, problems: [{ id: null, reason: '回答はオブジェクト (設問ID → 回答) で渡してください' }], answers, missing: [], offOption, multiOnSingle };
  }

  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const q = QUESTIONS[id];
    if (!q) {
      problems.push({ id, reason: '設問ID が問診の定義にありません' });
      continue;
    }
    const labels = optionLabels(q);

    const multiOnList = !isMultiQuestion(q) && q.answer_kind === 'list' && Array.isArray(v);
    if (isMultiQuestion(q) || multiOnList) {
      if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x.trim())) {
        problems.push({ id, reason: '複数選択の設問です。文字列の配列で渡してください' });
        continue;
      }
      const arr = (v as string[]).map((x) => x.trim());
      if (arr.length === 0) {
        problems.push({ id, reason: '空の配列です。該当なしは選択肢の「なし」等で渡してください' });
        continue;
      }
      if (labels.length) for (const x of arr) if (!labels.includes(x)) offOption.push({ id, value: x });
      if (multiOnList) multiOnSingle.push(id);
      answers[id] = arr;
      continue;
    }

    if (q.answer_kind === 'slider') {
      const max = q.slider_max ?? 10;
      const min = q.slider_min ?? 1;
      let n: number | null = null;
      if (typeof v === 'number' && Number.isInteger(v)) n = v;
      else if (typeof v === 'string') {
        const m = SLIDER_RE.exec(v.trim());
        if (m && Number(m[2]) === max) n = Number(m[1]);
        else if (/^\d{1,2}$/.test(v.trim())) n = Number(v.trim());
      }
      if (n === null || n < min || n > max) {
        problems.push({ id, reason: `${min}〜${max} の整数で渡してください` });
        continue;
      }
      // **engine と同じく数値で持つ** (live-controller.ts の toAnswerValue)。
      // 表示の「7 / 10」は formatAnswerLabel が付ける。文字列で持つと「7 / 10 / 10」になる (2026-12-05 実障害)
      answers[id] = n;
      continue;
    }

    if (typeof v !== 'string' || !v.trim()) {
      problems.push({ id, reason: '文字列で渡してください' });
      continue;
    }
    const s = v.trim();

    if (q.answer_kind === 'matrix') {
      const rows = q.matrix_rows ?? [];
      const cols = (q.matrix_cols ?? []).map((c) => c.label);
      const seen = new Set<string>();
      let bad = false;
      for (const part of s.split(' / ')) {
        const at = part.indexOf('：');
        const row = at < 0 ? '' : part.slice(0, at);
        const col = at < 0 ? '' : part.slice(at + 1);
        if (!rows.includes(row) || !cols.includes(col) || seen.has(row)) {
          problems.push({ id, reason: `「${part}」は 行：列 の形になっていないか、行・列が定義にありません` });
          bad = true;
          break;
        }
        seen.add(row);
      }
      if (!bad) answers[id] = s;
      continue;
    }

    if (labels.length && !labels.includes(s)) offOption.push({ id, value: s });
    answers[id] = s;
  }

  // 分岐: engine 自身の関数で判定する (整合ロジックを自作しない)
  const path = new Set(resolvePath(answers));
  for (const id of Object.keys(answers)) {
    if (!path.has(id)) {
      problems.push({ id, reason: 'ほかの回答の分岐で出ない設問に回答があります (アプリの問診では作られない組み合わせ)' });
    }
  }
  const missing = [...path].filter((id) => !(id in answers));

  if (Object.keys(answers).length === 0 && problems.length === 0) {
    problems.push({ id: null, reason: '回答が 1 件もありません' });
  }

  return { ok: problems.length === 0, problems, answers, missing, offOption, multiOnSingle };
}

/** `YYYY-MM-DD` が実在する暦日で、未来でないか (JST の今日まで) */
export function isPastOrTodayDate(d: unknown, now = new Date()): d is string {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, m, day] = d.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, day));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== day) return false;
  const jstToday = new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  return d <= jstToday;
}
