import { execFile } from "node:child_process";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { feeRateOf } from "@/lib/quant/engine";
import {
  emptyPmxtReport,
  hourUrl,
  PMXT_MAX_HOUR_BYTES,
  scorePmxtPairs,
  summarizeMaker,
  type PmxtHost,
  type PmxtHourProbe,
  type PmxtPair,
  type PmxtReport,
  type PmxtSnap,
} from "@/lib/quant/pmxt";
import type { BtSeries } from "@/lib/quant/backtest";

const execFileAsync = promisify(execFile);
const UA = { "User-Agent": "prediction-market-backtesting/1.0" };

const GRID: Array<{ host: PmxtHost; hour: string }> = [
  { host: "v1", hour: "2026-02-21T16" },
  { host: "v1", hour: "2026-03-01T00" },
  { host: "v2", hour: "2026-05-01T00" },
  { host: "v2", hour: "2026-06-01T00" },
  { host: "v2", hour: "2026-07-01T00" },
  { host: "v2", hour: "2026-08-01T00" },
  { host: "v2", hour: "2026-08-15T00" },
  { host: "v2", hour: "2026-08-30T00" },
];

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
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(90_000) });
  if (!res.ok) throw new Error(`http ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(dest, buf);
  return buf.length;
}

export async function runPmxtIngest(series: BtSeries[]): Promise<PmxtReport> {
  const probed = await Promise.all(GRID.map((g) => headHour(g.host, g.hour)));
  const sample = probed.find((p) => p.ok && p.bytes != null && p.bytes > 0 && p.bytes <= PMXT_MAX_HOUR_BYTES);
  const live = probed.filter((p) => p.ok);

  if (!sample) {
    const report = emptyPmxtReport(
      live.length
        ? `PMXT 档案通了 ${live.length} 小时，但最小小时仍超过 ${PMXT_MAX_HOUR_BYTES / 1_048_576}MB，这一层实验室不整段下载。`
        : "PMXT 小时档案探测失败。",
    );
    report.probed = probed;
    return report;
  }

  await mkdir("/tmp/pmxt", { recursive: true });
  const dest = `/tmp/pmxt/${sample.hour.replaceAll(":", "")}.parquet`;
  let bytes = sample.bytes ?? 0;
  const existing = await stat(dest).catch(() => null);
  if (!existing || existing.size < 1000) {
    bytes = await downloadHour(sample.url, dest);
  } else {
    bytes = existing.size;
  }
  const want = [
    ...new Set(series.flatMap((s) => [s.tokenId, s.noTokenId].filter((x): x is string => Boolean(x)))),
  ].slice(0, 400);
  const feeByToken = new Map<string, number>();
  for (const s of series) {
    const r = feeRateOf(s.category);
    feeByToken.set(s.tokenId, r);
    if (s.noTokenId) feeByToken.set(s.noTokenId, r);
  }
  let decoded: { rowN: number; tokenN: number; matchedN: number; snaps: PmxtSnap[]; pairs: PmxtPair[] } = {
    rowN: 0,
    tokenN: 0,
    matchedN: 0,
    snaps: [],
    pairs: [],
  };
  try {
    const { stdout } = await execFileAsync(
      "python3",
      ["scripts/pmxt_decode.py", dest, want.join(",")],
      { timeout: 90_000, maxBuffer: 16 * 1024 * 1024, cwd: process.cwd() },
    );
    decoded = JSON.parse(stdout) as typeof decoded;
  } catch (err) {
    const report = emptyPmxtReport(
      `小时 ${sample.hour} 已下载 ${(bytes / 1_048_576).toFixed(1)}MB，解码失败：${err instanceof Error ? err.message : "pyarrow"}`,
    );
    report.probed = probed;
    report.sampleHour = sample.hour;
    report.sampleBytes = bytes;
    return report;
  }

  const rows = scorePmxtPairs(decoded.pairs ?? [], (token) => feeByToken.get(token) ?? 0.04);
  const stats = summarizeMaker(rows);
  const reason = `L2 回测（不成交）。样本 ${sample.hour}，${rows.length} 对。Maker 同秒 ${cents(stats.makerSameMean)}，60 秒后 ${cents(stats.makerDelayMean)}，存活 ${(stats.makerSurvive * 100).toFixed(0)}%。Taker 卖一 ${cents(stats.takerSameMean)} → ${cents(stats.takerDelayMean)}。`;
  return {
    protocol: {
      strategy: "pmxt-l2",
      tape: "PMXT hourly L2 parquet (Kolberg / Nautilus)",
      latencyMs: 75,
      swept: "nothing",
      locked: [
        "L2 买卖一，不用中间价",
        "taker 官方费用曲线，maker 费 0",
        "静态延迟 75ms",
        "60 秒后看边是否还在",
        "一小时样本，不成交假设",
      ],
    },
    probed,
    sampleHour: sample.hour,
    sampleBytes: bytes,
    rowN: decoded.rowN,
    tokenN: decoded.tokenN,
    matchedN: decoded.matchedN,
    pairN: rows.length,
    makerSameMean: stats.makerSameMean,
    makerDelayMean: stats.makerDelayMean,
    takerSameMean: stats.takerSameMean,
    takerDelayMean: stats.takerDelayMean,
    makerSurvive: stats.makerSurvive,
    snaps: decoded.snaps.slice(0, 80),
    tradable: false,
    reason,
  };
}

function cents(n: number): string {
  const sign = n > 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}¢`;
}
