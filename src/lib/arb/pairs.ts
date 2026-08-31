/** Nested-threshold questions: higher bar implies lower bar (reach $100k ⇒ reach $85k). */

export type ThresholdQ = { stem: string; n: number; raw: string };

const MONOTONE =
  /\b(?:reach|hit|at\s+least|above|over|more\s+than|at\s+or\s+above)\b/i;
const PLUS = /(\d+)\+\s*(?:bps|bp|%|percent)?/i;

export function monotoneThreshold(question: string): ThresholdQ | null {
  const q = question.trim();
  if (!MONOTONE.test(q) && !PLUS.test(q)) return null;
  const money = q.match(
    /^(.*?)(?:reach|hit|at\s+least|above|over|more\s+than|at\s+or\s+above)\s*\$?\s*([\d,]+(?:\.\d+)?)\s*(k|m)?/i,
  );
  if (money) {
    let n = Number(String(money[2]).replace(/,/g, ""));
    if (!Number.isFinite(n)) return null;
    const unit = (money[3] ?? "").toLowerCase();
    if (unit === "k") n *= 1_000;
    if (unit === "m") n *= 1_000_000;
    return { stem: normStem(money[1]), n, raw: q };
  }
  const plus = q.match(/^(.*?)(\d+)\+\s*(?:bps|bp)?/i);
  if (plus && MONOTONE.test(q) === false) {
    // "50+ bps" on a NegRisk Fed event is exclusive, not nested — caller filters.
    const n = Number(plus[2]);
    if (!Number.isFinite(n)) return null;
    return { stem: normStem(plus[1]), n, raw: q };
  }
  return null;
}

function normStem(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ").trim();
}

export type PairRef<T> = { a: T; b: T; aN: number; bN: number };

/** A is the stricter (higher) threshold. A ⇒ B. Skip NegRisk exclusives. */
export function implicationPairs<T extends { event_id: string; question: string; neg_risk: boolean }>(
  markets: T[],
): Array<PairRef<T>> {
  const groups = new Map<string, Array<{ m: T; t: ThresholdQ }>>();
  for (const m of markets) {
    if (m.neg_risk) continue;
    const t = monotoneThreshold(m.question);
    if (!t || !t.stem) continue;
    const key = `${m.event_id}::${t.stem}`;
    const list = groups.get(key) ?? [];
    list.push({ m, t });
    groups.set(key, list);
  }
  const out: Array<PairRef<T>> = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((x, y) => y.t.n - x.t.n);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].t.n <= list[j].t.n) continue;
        out.push({
          a: list[i].m,
          b: list[j].m,
          aN: list[i].t.n,
          bN: list[j].t.n,
        });
      }
    }
  }
  return out;
}

export type CalibBin = { lo: number; hi: number; n: number; mean: number };

export function priceDeciles(prices: number[]): CalibBin[] {
  const bins: CalibBin[] = [];
  for (let i = 0; i < 10; i++) {
    const lo = i / 10;
    const hi = (i + 1) / 10;
    const hit =
      i === 9
        ? prices.filter((p) => p >= lo && p <= hi)
        : prices.filter((p) => p >= lo && p < hi);
    const mean = hit.length ? hit.reduce((a, b) => a + b, 0) / hit.length : 0;
    bins.push({ lo, hi, n: hit.length, mean });
  }
  return bins;
}
