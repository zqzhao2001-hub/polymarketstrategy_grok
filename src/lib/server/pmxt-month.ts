import { createServerFn } from "@tanstack/react-start";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { rollupPmxtMonth, type PmxtHourStat, type PmxtMonthProgress } from "@/lib/quant/pmxt-month";

const JSONL = "/workspace/.data/pmxt-aug-2026.jsonl";
const PID = "/workspace/.data/pmxt-aug-2026.pid";

function runnerAlive(): boolean {
  try {
    if (!existsSync(PID)) return false;
    const raw = readFileSync(PID, "utf8").trim();
    return Boolean(raw) && existsSync(`/proc/${raw}`);
  } catch {
    return false;
  }
}

export async function readPmxtMonth(): Promise<PmxtMonthProgress> {
  let rows: PmxtHourStat[] = [];
  try {
    const text = await readFile(JSONL, "utf8");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      const r = JSON.parse(line) as PmxtHourStat;
      if (r.hour) rows.push(r);
    }
  } catch {
    rows = [];
  }
  return rollupPmxtMonth(rows, runnerAlive());
}

export const getPmxtMonth = createServerFn({ method: "GET" }).handler(async () => readPmxtMonth());
