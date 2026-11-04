/** August 2026 full-month L2 run. One row per hour from the jsonl checkpoint. */

export const PMXT_MONTH = "2026-08";
export const PMXT_MONTH_DAYS = 31;
export const PMXT_MONTH_HOURS = 31 * 24;
export const PMXT_ARCHIVE_LAST = "2026-08-10T00";

export type PmxtHourStat = {
  hour: string;
  pairN: number;
  n75?: number | null;
  n60?: number | null;
  maker1ms?: number | null;
  maker75?: number | null;
  maker60?: number | null;
  taker1ms?: number | null;
  taker60?: number | null;
  merge1ms?: number | null;
  merge75?: number | null;
  merge60?: number | null;
  multiN?: number | null;
  bytes: number;
  skip: string | null;
};

export type PmxtCellState = "done" | "fail" | "pending" | "none";

export type PmxtMonthCell = {
  hour: string;
  day: number;
  h: number;
  state: PmxtCellState;
  maker60: number | null;
  pairN: number;
};

export type PmxtMonthProgress = {
  month: string;
  calendarHours: number;
  archiveHours: number;
  doneHours: number;
  skipHours: number;
  pendingHours: number;
  pairN: number;
  maker1ms: number | null;
  maker75: number | null;
  maker60: number | null;
  taker60: number | null;
  lastHour: string | null;
  running: boolean;
  hours: PmxtHourStat[];
  cells: PmxtMonthCell[];
};

export function hourKey(day: number, h: number): string {
  return `${PMXT_MONTH}-${String(day).padStart(2, "0")}T${String(h).padStart(2, "0")}`;
}

export function archiveHours(): string[] {
  const out: string[] = [];
  for (let d = 1; d <= PMXT_MONTH_DAYS; d++) {
    for (let h = 0; h < 24; h++) {
      const key = hourKey(d, h);
      out.push(key);
      if (key === PMXT_ARCHIVE_LAST) return out;
    }
  }
  return out;
}

function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function failed(r: PmxtHourStat): boolean {
  return Boolean(r.skip) || !r.pairN;
}

export function rollupPmxtMonth(rows: PmxtHourStat[], running: boolean): PmxtMonthProgress {
  const byHour = new Map(rows.map((r) => [r.hour, r]));
  const arch = new Set(archiveHours());
  const done = rows.filter((r) => !failed(r));
  const skip = rows.filter((r) => failed(r));
  const cells: PmxtMonthCell[] = [];
  for (let d = 1; d <= PMXT_MONTH_DAYS; d++) {
    for (let h = 0; h < 24; h++) {
      const hour = hourKey(d, h);
      const hit = byHour.get(hour);
      let state: PmxtCellState = "none";
      if (hit && !failed(hit)) state = "done";
      else if (hit && failed(hit)) state = "fail";
      else if (arch.has(hour)) state = "pending";
      cells.push({
        hour,
        day: d,
        h,
        state,
        maker60: hit?.maker60 ?? null,
        pairN: hit?.pairN ?? 0,
      });
    }
  }
  return {
    month: PMXT_MONTH,
    calendarHours: PMXT_MONTH_HOURS,
    archiveHours: arch.size,
    doneHours: done.length,
    skipHours: skip.length,
    pendingHours: Math.max(0, arch.size - done.length),
    pairN: done.reduce((n, r) => n + (r.pairN || 0), 0),
    maker1ms: mean(done.map((r) => r.maker1ms).filter((x): x is number => x != null)),
    maker75: mean(done.map((r) => r.maker75).filter((x): x is number => x != null)),
    maker60: mean(done.map((r) => r.maker60).filter((x): x is number => x != null)),
    taker60: mean(done.map((r) => r.taker60).filter((x): x is number => x != null)),
    lastHour: rows.at(-1)?.hour ?? null,
    running,
    hours: rows,
    cells,
  };
}
