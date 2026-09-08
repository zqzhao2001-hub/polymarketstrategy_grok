/** Month L2 logs. New months do not need a React page.
 *
 * Drop `.data/pmxt-YYYY-MM.jsonl` (or run `python3 scripts/run_pmxt_month.py YYYY-MM`).
 * Optional: set how far the public archive goes for that month.
 */
export type VizSource = {
  id: string;
  title: string;
  jsonl: string;
  archiveLast?: string;
  note?: string;
  pid?: string;
};

const MONTH_NAME: Record<string, string> = {
  "01": "1 月",
  "02": "2 月",
  "03": "3 月",
  "04": "4 月",
  "05": "5 月",
  "06": "6 月",
  "07": "7 月",
  "08": "8 月",
  "09": "9 月",
  "10": "10 月",
  "11": "11 月",
  "12": "12 月",
};

const NAME_TO_MM: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

/** Known holes in the public PMXT dump. Unknown months = 有多少测多少. */
export const PMXT_ARCHIVE_LAST: Record<string, string> = {
  "2026-08": "2026-08-10T00",
};

export function parsePmxtMonth(fileOrId: string): string | null {
  const base = fileOrId.replace(/^.*\//, "").replace(/\.jsonl$/, "");
  const iso = base.match(/(\d{4})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const named = base.match(/^pmxt-([a-z]+)-(\d{4})$/i);
  if (named) {
    const mm = NAME_TO_MM[named[1].toLowerCase()];
    return mm ? `${named[2]}-${mm}` : null;
  }
  return null;
}

export function titleForMonth(ym: string): string {
  const mm = ym.slice(5, 7);
  return `${MONTH_NAME[mm] ?? ym}整月 L2`;
}

export function sourceForLog(jsonl: string): VizSource {
  const id = jsonl.replace(/^.*\//, "").replace(/\.jsonl$/, "");
  const ym = parsePmxtMonth(id) ?? id;
  const last = PMXT_ARCHIVE_LAST[ym];
  return {
    id,
    title: titleForMonth(ym),
    jsonl,
    archiveLast: last,
    note: last
      ? `公开档案到 ${last}。之后的格子是没有文件，不是没跑。不成交。`
      : "有多少小时测多少。不成交。",
    pid: jsonl.replace(/\.jsonl$/, ".pid"),
  };
}

/** Kept for override files. Empty = rely on glob + archive map. */
export const VIZ_SOURCES: VizSource[] = [];
