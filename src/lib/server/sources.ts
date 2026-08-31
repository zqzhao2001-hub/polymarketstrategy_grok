import { createServerFn } from "@tanstack/react-start";
import { SOURCE_CATALOG, type SourceDef } from "@/lib/sources/catalog";

export type ProbeStatus = "live" | "down" | "unwired" | "deprecated" | "auth";

export type SourceProbe = SourceDef & {
  status: ProbeStatus;
  ms: number | null;
  detail: string;
};

type Box = { at: number; rows: SourceProbe[] };
const g = globalThis as typeof globalThis & { __orbitSourceProbe__?: Box };

const UA = { "User-Agent": "OrbitDesk/1.0 (research)", Accept: "application/json" };

async function ping(src: SourceDef): Promise<{ status: ProbeStatus; ms: number | null; detail: string }> {
  if (!src.probeUrl) {
    if (src.auth === "key") return { status: "auth", ms: null, detail: "需要密钥，未探测" };
    if (src.layer === "deprecated") return { status: "deprecated", ms: null, detail: "已停用" };
    return { status: "unwired", ms: null, detail: src.wired ? "已接入，无 HTTP 探针" : "目录项，未接实时探针" };
  }
  const t0 = Date.now();
  try {
    const init: RequestInit =
      src.id === "goldsky-v1"
        ? {
            method: "POST",
            headers: { ...UA, "content-type": "application/json" },
            body: JSON.stringify({ query: "{ _meta { block { number } } }" }),
          }
        : { headers: UA };
    const res = await fetch(src.probeUrl, { ...init, signal: AbortSignal.timeout(8000) });
    const ms = Date.now() - t0;
    const text = await res.text();
    if (src.id === "goldsky-v1" || /deprecated|paused/i.test(text)) {
      return { status: "deprecated", ms, detail: "官方停用，数据不可用" };
    }
    if (!res.ok) return { status: "down", ms, detail: `HTTP ${res.status}` };
    return { status: "live", ms, detail: `${text.length}B` };
  } catch (err) {
    return {
      status: "down",
      ms: Date.now() - t0,
      detail: err instanceof Error ? err.message : "probe failed",
    };
  }
}

export const getSourceBoard = createServerFn({ method: "GET" }).handler(async () => {
  const now = Date.now();
  if (g.__orbitSourceProbe__ && now - g.__orbitSourceProbe__.at < 45_000) {
    return { probedAt: g.__orbitSourceProbe__.at, rows: g.__orbitSourceProbe__.rows };
  }
  const rows: SourceProbe[] = await Promise.all(
    SOURCE_CATALOG.map(async (src) => {
      const p = await ping(src);
      return { ...src, ...p };
    }),
  );
  g.__orbitSourceProbe__ = { at: now, rows };
  return { probedAt: now, rows };
});
