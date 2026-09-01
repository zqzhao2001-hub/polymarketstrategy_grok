import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import {
  emptyPmxtReport,
  hourUrl,
  PMXT_LOCKED_HOURS,
  PMXT_MAX_HOUR_BYTES,
  scorePmxtPairs,
  summarizeMaker,
  type PmxtHost,
  type PmxtHourProbe,
  type PmxtMonthRow,
  type PmxtPair,
  type PmxtReport,
  type PmxtSnap,
} from "@/lib/quant/pmxt";

const execFileAsync = promisify(execFile);
const UA = { "User-Agent": "prediction-market-backtesting/1.0" };

async function headHour(host: PmxtHost, hour: string): Promise<PmxtHourProbe> {
  const url = hourUrl(host, hour);
  try {
    const res = await fetch(url, { method: "HEAD", headers: UA, signal: AbortSignal.timeout(12_000) });
    const bytes = Number(res.headers.get("content-length"));
    return {
      hour,
      host,
      url,
      bytes: Number.isFinite(bytes) && bytes > 0 ? bytes : null,
      ok: res.ok,
    };
  } catch {
    return { hour, host, url, bytes: null, ok: false };
  }
}

async function downloadHour(url: string, dest: string): Promise<number> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(600_000) });
  if (!res.ok || !res.body) throw new Error(`http ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(dest));
  const s = await stat(dest);
  return s.size;
}

export async function runPmxtIngest(): Promise<PmxtReport> {
  const probed = await Promise.all(PMXT_LOCKED_HOURS.map((g) => headHour(g.host, g.hour)));
  const months: PmxtMonthRow[] = [];
  let rowN = 0;
  let tokenN = 0;
  let pairN = 0;
  let sampleHour: string | null = null;
  let sampleBytes = 0;
  const allRows: ReturnType<typeof scorePmxtPairs> = [];
  let snaps: PmxtSnap[] = [];

  await mkdir("/tmp/pmxt", { recursive: true });

  for (const probe of probed) {
    const month = probe.hour.slice(0, 7);
    if (!probe.ok || probe.bytes == null || probe.bytes < 1000) {
      months.push({
        month,
        hour: probe.hour,
        pairN: 0,
        makerSame: 0,
        makerDelay: 0,
        takerDelay: 0,
        bytes: probe.bytes ?? 0,
        skipped: "404 或空文件",
      });
      continue;
    }
    if (probe.bytes > PMXT_MAX_HOUR_BYTES) {
      months.push({
        month,
        hour: probe.hour,
        pairN: 0,
        makerSame: 0,
        makerDelay: 0,
        takerDelay: 0,
        bytes: probe.bytes,
        skipped: `>${(PMXT_MAX_HOUR_BYTES / 1_048_576).toFixed(0)}MB，超出本实验室磁盘上限`,
      });
      continue;
    }

    const dest = `/tmp/pmxt/${probe.hour.replaceAll(":", "")}.parquet`;
    let bytes = probe.bytes;
    try {
      const existing = await stat(dest).catch(() => null);
      if (!existing || existing.size < 1000) {
        bytes = await downloadHour(probe.url, dest);
      } else {
        bytes = existing.size;
      }
      const { stdout } = await execFileAsync("python3", ["scripts/pmxt_decode.py", dest], {
        timeout: 300_000,
        maxBuffer: 32 * 1024 * 1024,
        cwd: process.cwd(),
      });
      const decoded = JSON.parse(stdout) as {
        rowN: number;
        tokenN: number;
        snaps: PmxtSnap[];
        pairs: PmxtPair[];
      };
      const rows = scorePmxtPairs(decoded.pairs ?? [], () => 0.04);
      const stats = summarizeMaker(rows);
      months.push({
        month,
        hour: probe.hour,
        pairN: rows.length,
        makerSame: stats.makerSameMean,
        makerDelay: stats.makerDelayMean,
        takerDelay: stats.takerDelayMean,
        bytes,
        skipped: null,
      });
      rowN += decoded.rowN;
      tokenN += decoded.tokenN;
      pairN += rows.length;
      allRows.push(...rows);
      if (!sampleHour) {
        sampleHour = probe.hour;
        sampleBytes = bytes;
        snaps = decoded.snaps ?? [];
      }
    } catch (err) {
      months.push({
        month,
        hour: probe.hour,
        pairN: 0,
        makerSame: 0,
        makerDelay: 0,
        takerDelay: 0,
        bytes,
        skipped: err instanceof Error ? err.message.slice(0, 80) : "decode failed",
      });
    } finally {
      await rm(dest, { force: true }).catch(() => undefined);
    }
  }

  const stats = summarizeMaker(allRows);
  const loaded = months.filter((m) => !m.skipped);
  const skipped = months.filter((m) => m.skipped);
  const reason = loaded.length
    ? `L2 月历 ${loaded.map((m) => m.hour).join("、")}。${pairN} 对。Maker 60s ${cents(stats.makerDelayMean)}，Taker 60s ${cents(stats.takerDelayMean)}。跳过 ${skipped.length} 小时（>${(PMXT_MAX_HOUR_BYTES / 1_048_576).toFixed(0)}MB 或空）。不成交。1 月无档案。`
    : "锁死的月历小时全部跳过或失败。";

  return {
    protocol: {
      strategy: "pmxt-l2",
      tape: "PMXT hourly L2 parquet (Kolberg / Nautilus)",
      latencyMs: 75,
      swept: "nothing",
      locked: [
        "L2 买卖一，不用中间价",
        "taker 未知 token 按 4% 曲线，maker 费 0",
        "每月 1 日 00:00 UTC，档案起点 2026-02-21T16",
        "L2 原生 tick，1 毫秒时间戳",
        "taker 未知 token 按 4% 曲线，maker 费 0",
        "每月 1 日 00:00 UTC，档案起点 2026-02-21T16",
        "只跳过 404/空；800MB 以内整点都下",
        "齐边 |Δt| ≤ 1ms，+75ms 延迟，+60s 存活，不成交",
      ],
    },
    probed,
    sampleHour,
    sampleBytes,
    rowN,
    tokenN,
    matchedN: pairN,
    pairN,
    makerSameMean: stats.makerSameMean,
    makerDelayMean: stats.makerDelayMean,
    takerSameMean: stats.takerSameMean,
    takerDelayMean: stats.takerDelayMean,
    makerSurvive: stats.makerSurvive,
    months,
    snaps,
    tradable: false,
    reason,
  };
}

function cents(n: number): string {
  const sign = n > 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}¢`;
}
