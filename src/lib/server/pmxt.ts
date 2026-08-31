import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import {
  emptyPmxtReport,
  hourUrl,
  PMXT_MAX_HOUR_BYTES,
  type PmxtHost,
  type PmxtHourProbe,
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
  const mb = (n: number | null) => (n == null ? "?" : `${(n / 1_048_576).toFixed(0)}MB`);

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
  const dest = `/tmp/pmxt/${sample.hour.replace(":", "")}.parquet`;
  const bytes = await downloadHour(sample.url, dest);
  const want = [
    ...new Set(series.flatMap((s) => [s.tokenId, s.noTokenId].filter((x): x is string => Boolean(x)))),
  ].slice(0, 400);
  let decoded = { rowN: 0, tokenN: 0, matchedN: 0, snaps: [] as PmxtSnap[] };
  try {
    const { stdout } = await execFileAsync(
      "python3",
      ["scripts/pmxt_decode.py", dest, want.join(",")],
      { timeout: 60_000, maxBuffer: 8 * 1024 * 1024, cwd: process.cwd() },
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

  const reason = `Kolberg/PMXT L2。样本 ${sample.hour} ${mb(bytes)}，${decoded.rowN} 行，${decoded.tokenN} 个 token，对上库存 ${decoded.matchedN}。小时档案 6–530MB，不做全书回放。Maker 仍不可下单。`;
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
        "单小时样本不是全书回放",
      ],
    },
    probed,
    sampleHour: sample.hour,
    sampleBytes: bytes,
    rowN: decoded.rowN,
    tokenN: decoded.tokenN,
    matchedN: decoded.matchedN,
    snaps: decoded.snaps.slice(0, 80),
    tradable: false,
    reason,
  };
}
