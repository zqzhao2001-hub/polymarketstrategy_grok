import { createServerFn } from "@tanstack/react-start";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { parsePmxtMonth, sourceForLog, VIZ_SOURCES, type VizSource } from "@/lib/quant/viz-sources";
import {
  normalizeVizDoc,
  vizFromFamily,
  vizFromHourLog,
  type FamilyLike,
  type VizDoc,
} from "@/lib/quant/viz-doc";

const DATA = "/workspace/.data";
const VIZ_DIR = `${DATA}/viz`;

function parseJsonl(path: string) {
  try {
    return readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

function runnerAlive(pidFile?: string): boolean {
  if (!pidFile || !existsSync(pidFile)) return false;
  try {
    const pid = readFileSync(pidFile, "utf8").trim();
    return Boolean(pid) && existsSync(`/proc/${pid}`);
  } catch {
    return false;
  }
}

function loadHints(): VizSource[] {
  try {
    const raw = JSON.parse(readFileSync(`${VIZ_DIR}/sources.json`, "utf8")) as VizSource[];
    if (Array.isArray(raw) && raw.length) return raw;
  } catch {
    /* committed list */
  }
  return VIZ_SOURCES;
}

function globHourLogs(): VizSource[] {
  const out: VizSource[] = [];
  try {
    const names = readdirSync(DATA).filter((name) => /^pmxt-.*\.jsonl$/.test(name));
    names.sort((a, b) => {
      const iso = (n: string) => (/pmxt-\d{4}-\d{2}\.jsonl$/.test(n) ? 0 : 1);
      return iso(a) - iso(b) || a.localeCompare(b);
    });
    for (const name of names) {
      const hint = sourceForLog(`${DATA}/${name}`);
      out.push(hint);
    }
  } catch {
    /* empty */
  }
  return out;
}

async function fromFiles(): Promise<VizDoc[]> {
  const docs: VizDoc[] = [];
  try {
    for (const name of readdirSync(VIZ_DIR)) {
      if (!name.endsWith(".json") || name === "sources.json") continue;
      try {
        const raw = JSON.parse(await readFile(`${VIZ_DIR}/${name}`, "utf8"));
        const doc = normalizeVizDoc(raw);
        if (doc) docs.push(doc);
      } catch {
        /* skip bad file */
      }
    }
  } catch {
    /* no dir yet */
  }
  return docs;
}

export async function loadVizDocs(): Promise<VizDoc[]> {
  const byId = new Map<string, VizDoc>();
  for (const doc of await fromFiles()) byId.set(doc.id, doc);

  const hints = [...loadHints(), ...globHourLogs()];
  const seenYm = new Set<string>();
  const seenPath = new Set<string>();
  for (const hint of hints) {
    if (seenPath.has(hint.jsonl) || !existsSync(hint.jsonl)) continue;
    seenPath.add(hint.jsonl);
    const ym = parsePmxtMonth(hint.id) ?? hint.id;
    if (seenYm.has(ym)) continue;
    seenYm.add(ym);
    const rows = parseJsonl(hint.jsonl);
    if (!rows.length && byId.has(hint.id)) continue;
    byId.set(
      hint.id,
      vizFromHourLog(hint.id, hint.title, rows, {
        running: runnerAlive(hint.pid),
        archiveLast: hint.archiveLast,
        note: hint.note,
      }),
    );
  }

  try {
    const raw = JSON.parse(await readFile(`${DATA}/bt-overview.json`, "utf8")) as FamilyLike[];
    if (Array.isArray(raw)) {
      for (const fam of raw) {
        if (!fam?.id || !fam.name) continue;
        const doc = vizFromFamily(fam);
        if (!byId.has(doc.id)) byId.set(doc.id, doc);
      }
    }
  } catch {
    /* snapshot optional */
  }

  return [...byId.values()];
}

export const getVizDocs = createServerFn({ method: "GET" }).handler(async () => loadVizDocs());
