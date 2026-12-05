/**
 * 文章案の検証ゲート。**不合格の文は 1 文ずつ落とし、報告書全体は止めない** (局所保留)。
 *
 * 1. 根拠 ID が 1 つ以上あり、すべて Evidence Bundle に存在する
 * 2. 文中の数値が、引いた事実 (値・基準値・補足) のどれかと一致する
 *    = **元データに無い数値を紙面に出さない**
 * 3. 禁止表現 (診断の断定・治癒の約束・恐怖をあおる語・独断の受診時期) を含まない
 * 4. HTML/マークアップを含まない・長すぎない
 */
import type { EvidenceBundle, EvidenceText, Fact, TextPlan } from './types';

export const FORBIDDEN: { re: RegExp; reason: string }[] = [
  { re: /と診断|診断されます|病気です|がんです|罹患しています/, reason: '診断の断定' },
  { re: /必ず(治|改善|下が|防げ)|治ります|完治|予防できます/, reason: '効果の断定' },
  { re: /要注意|危険です|手遅れ|命に関わ/, reason: '不安をあおる表現' },
  { re: /(今すぐ|直ちに|至急|すぐに)(受診|病院)/, reason: '受診時期の独断指定' },
  { re: /(服薬|薬)を(やめ|中止|減ら)/, reason: '治療の指示' },
  { re: /(\d+)\s*(kcal|キロカロリー)\s*(以下|以内|まで)に(制限|抑え)/, reason: '栄養制限の創作' },
];

const MAX_LEN = 240;

/** 英字に続く数字 (HbA1c・CA19-9 等) は項目名の一部。数字で始まる語 (1200kcal) は数値として扱う。 */
const ALNUM_NAME = /[A-Za-z]+\d+[A-Za-z\d-]*/g;

function numbersIn(text: string): string[] {
  return (text.replace(ALNUM_NAME, ' ').match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n)));
}

function factNumbers(f: Fact): Set<string> {
  const s = new Set<string>();
  const addAll = (v: unknown) => {
    if (v === null || v === undefined) return;
    for (const n of String(v).match(/\d+(?:\.\d+)?/g) ?? []) s.add(String(Number(n)));
  };
  addAll(f.value); addAll(f.refLow); addAll(f.refHigh); addAll(f.name); addAll(f.unit);
  for (const v of Object.values(f.attrs ?? {})) addAll(v);
  return s;
}

export interface CheckResult { ok: boolean; reason?: string }

export function checkText(t: EvidenceText, facts: Map<string, Fact>): CheckResult {
  if (!t.text || !t.text.trim()) return { ok: false, reason: 'empty' };
  if (t.text.length > MAX_LEN) return { ok: false, reason: 'too_long' };
  if (/[<>]|https?:\/\//.test(t.text)) return { ok: false, reason: 'markup_or_url' };
  if (!t.evidenceIds?.length) return { ok: false, reason: 'no_evidence' };
  const cited: Fact[] = [];
  for (const id of t.evidenceIds) {
    const f = facts.get(id);
    if (!f) return { ok: false, reason: `unknown_evidence:${id}` };
    cited.push(f);
  }
  const allowed = new Set<string>();
  for (const f of cited) for (const n of factNumbers(f)) allowed.add(n);
  for (const n of numbersIn(t.text)) {
    if (!allowed.has(n)) return { ok: false, reason: `number_not_in_evidence:${n}` };
  }
  for (const fb of FORBIDDEN) if (fb.re.test(t.text)) return { ok: false, reason: `forbidden:${fb.reason}` };
  return { ok: true };
}

/** TextPlan の全文を検査し、不合格の文を取り除いた新しい TextPlan と落とした文の記録を返す。 */
export function validatePlan(plan: TextPlan, bundle: EvidenceBundle) {
  const facts = new Map(bundle.facts.map((f) => [f.factId, f]));
  const dropped: { text: string; reason: string }[] = [];
  const keep = (t: EvidenceText | null | undefined): t is EvidenceText => {
    if (!t) return false;
    const r = checkText(t, facts);
    if (!r.ok) dropped.push({ text: t.text, reason: r.reason! });
    return r.ok;
  };
  const list = (ts: EvidenceText[]) => ts.filter(keep);
  const out: TextPlan = {
    ...plan,
    strengths: list(plan.strengths),
    needsAttention: list(plan.needsAttention),
    priorityAction: keep(plan.priorityAction) ? plan.priorityAction : null,
    actions: plan.actions.filter((a) => keep(a.title) && keep(a.rationale)),
    findings: plan.findings
      .filter((c) => c.factIds.length && c.factIds.every((id) => facts.has(id)))
      .map((c) => { const na: EvidenceText = c.nextAction; return keep(na) ? c : { ...c, nextAction: { ...c.nextAction, text: '' } }; }),
    dietFocus: list(plan.dietFocus),
    dietGood: list(plan.dietGood),
    exerciseGood: list(plan.exerciseGood),
    exerciseImprove: list(plan.exerciseImprove),
    sleepKeep: list(plan.sleepKeep),
    sleepImprove: list(plan.sleepImprove),
  };
  return { plan: out, dropped };
}
