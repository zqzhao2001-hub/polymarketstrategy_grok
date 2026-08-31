import { FAMILY_LABEL, MARKET_LABEL } from "@/lib/taxonomy";

export const CATEGORY_LABEL: Record<string, string> = {
  ...MARKET_LABEL,
  us_stocks: "金融",
  crypto_short: "加密",
  general: "跨市场",
};

export { FAMILY_LABEL, MARKET_LABEL };


export const STATUS_LABEL: Record<string, string> = {
  catalogued: "已入库",
  ai_reading: "AI 阅读中",
  evaluated: "已评估",
  queued_backtest: "待回测",
  paper: "模拟盘",
  archived: "归档",
};

export const STATUS_TONE: Record<
  string,
  "default" | "accent" | "ok" | "warn" | "danger"
> = {
  catalogued: "default",
  ai_reading: "accent",
  evaluated: "ok",
  queued_backtest: "warn",
  paper: "ok",
  archived: "danger",
};

export const PRIORITY_LABEL: Record<number, string> = {
  1: "P1 立刻",
  2: "P2 高",
  3: "P3 中",
  4: "P4 低",
  5: "P5 观察",
};

export const STATUS_FLOW = [
  "catalogued",
  "ai_reading",
  "evaluated",
  "queued_backtest",
  "paper",
  "archived",
] as const;
