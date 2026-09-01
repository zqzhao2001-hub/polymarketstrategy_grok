#!/usr/bin/env node
/** Locked monthly L2 sample. Not imported by the app. */
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const MAX = 800 * 1024 * 1024;
const HOURS = [
  ["v1", "2026-02-21T16"],
  ["v1", "2026-03-01T00"],
  ["v1", "2026-04-01T00"],
  ["v2", "2026-05-01T00"],
  ["v2", "2026-06-01T00"],
  ["v2", "2026-07-01T00"],
  ["v2", "2026-08-01T00"],
];
const BASE = { v1: "https://r2.pmxt.dev", v2: "https://r2v2.pmxt.dev" };
const UA = { "User-Agent": "OrbitDesk/1.0" };

function makerNet(yb, nb) {
  return 1 - yb - nb;
}
function takerNet(ya, na) {
  const fee = 0.04;
  const cost = ya * (1 + fee * (1 - ya)) + na * (1 + fee * (1 - na));
  return 1 - cost;
}
function mean(xs) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

const rows = [];
await mkdir("/tmp/pmxt", { recursive: true });

for (const [host, hour] of HOURS) {
  const url = `${BASE[host]}/polymarket_orderbook_${hour}.parquet`;
  process.stderr.write(`HEAD ${hour}\n`);
  let bytes = 0;
  try {
    const head = await fetch(url, { method: "HEAD", headers: UA, signal: AbortSignal.timeout(12_000) });
    bytes = Number(head.headers.get("content-length") || 0);
    if (!head.ok || bytes < 1000) {
      rows.push({ hour, bytes, skip: "404 或空", pairN: 0 });
      continue;
    }
    if (bytes > MAX) {
      rows.push({ hour, bytes, skip: `>${(MAX / 1048576).toFixed(0)}MB`, pairN: 0 });
      continue;
    }
    const dest = `/tmp/pmxt/${hour.replaceAll(":", "")}.parquet`;
    const existing = await stat(dest).catch(() => null);
    if (!existing || existing.size < 1000) {
      process.stderr.write(`GET ${hour} ${(bytes / 1048576).toFixed(1)}MB\n`);
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(600_000) });
      if (!res.ok || !res.body) throw new Error(`http ${res.status}`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
      bytes = (await stat(dest)).size;
    }
    const { stdout } = await execFileAsync("python3", ["scripts/pmxt_decode.py", dest], {
      timeout: 300_000,
      maxBuffer: 32 * 1024 * 1024,
      cwd: process.cwd(),
    });
    const decoded = JSON.parse(stdout);
    const pairs = decoded.pairs ?? [];
    const makerD = [];
    const takerD = [];
    const makerS = [];
    for (const p of pairs) {
      makerS.push(makerNet(p.yesBid, p.noBid));
      if (p.delayYesBid != null && p.delayNoBid != null) makerD.push(makerNet(p.delayYesBid, p.delayNoBid));
      if (p.delayYesAsk != null && p.delayNoAsk != null) takerD.push(takerNet(p.delayYesAsk, p.delayNoAsk));
    }
    rows.push({
      hour,
      bytes,
      skip: null,
      pairN: pairs.length,
      makerSame: mean(makerS),
      makerDelay: mean(makerD),
      takerDelay: mean(takerD),
    });
    process.stderr.write(`OK ${hour} pairs=${pairs.length} delay=${makerD.length}\n`);
  } catch (err) {
    rows.push({ hour, bytes, skip: err instanceof Error ? err.message.slice(0, 80) : "fail", pairN: 0 });
  }
}

console.log(JSON.stringify({ rows }, null, 2));
