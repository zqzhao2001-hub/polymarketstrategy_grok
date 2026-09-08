/** Live hour-log sources. Add a row here (or drop `.data/viz/sources.json`)
 * when a new month / tape appears. The renderer does not change. */
export type VizSource = {
  id: string;
  title: string;
  jsonl: string;
  archiveLast?: string;
  note?: string;
  pid?: string;
};

export const VIZ_SOURCES: VizSource[] = [
  {
    id: "pmxt-aug-2026",
    title: "8 月整月 L2",
    jsonl: "/workspace/.data/pmxt-aug-2026.jsonl",
    archiveLast: "2026-08-10T00",
    note: "公开档案到 08-10T00。灰格是没有文件。不成交。",
    pid: "/workspace/.data/pmxt-aug-2026.pid",
  },
];
