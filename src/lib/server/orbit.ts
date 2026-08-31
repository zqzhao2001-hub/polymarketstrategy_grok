import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { composite } from "@/lib/quant/dims";
import { KERNEL_CODE } from "@/lib/quant/kernels";
import { scoreOf } from "@/lib/quant/scorecards";

export type StrategyRow = {
  id: number;
  slug: string;
  name: string;
  name_en: string;
  category: string;
  subcategory: string;
  status: string;
  priority: number;
  confidence: number;
  source_lang: string;
  source_date: string;
  github_url: string;
  stars: number;
  edge_type: string;
  family: string;
  paper_ready: boolean;
  fee_sensitive: boolean;
  summary: string;
  mechanism: string;
  risks: string;
  orbit_layer: string;
  next_action: string;
  created_at: string;
};

export type NoteRow = {
  id: number;
  strategy_id: number;
  body: string;
  created_at: string;
};

export type EvalRow = {
  id: number;
  strategy_id: number;
  verdict: string;
  score: number;
  body: string;
  created_at: string;
};

export type EventRow = {
  id: number;
  strategy_id: number;
  event_type: string;
  detail: string;
  created_at: string;
  name?: string;
};

export type HarvestRow = {
  id: number;
  month: string;
  channel: string;
  scanned: number;
  kept: number;
  spam: number;
  highlight: string;
  notes: string;
};

export type SourceRow = {
  id: number;
  name: string;
  kind: string;
  url: string;
  coverage: string;
  notes: string;
  priority: number;
};


export const listStrategies = createServerFn({ method: "GET" }).handler(
  async () => {
    const sql = await getSql();
    return sql<StrategyRow>`
      select id, slug, name, name_en, category, subcategory, status, priority,
             confidence, source_lang, source_date, github_url, stars, edge_type,
             family, paper_ready, fee_sensitive, summary, mechanism, risks, orbit_layer,
             next_action, created_at::text as created_at
      from strategies
      order by priority asc, confidence desc, id asc
    `;
  },
);

export const getDashboard = createServerFn({ method: "GET" }).handler(
  async () => {
    const sql = await getSql();
    const strategies = await sql<StrategyRow>`
      select id, slug, name, name_en, category, subcategory, status, priority,
             confidence, source_lang, source_date, github_url, stars, edge_type,
             family, paper_ready, fee_sensitive, summary, mechanism, risks, orbit_layer,
             next_action, created_at::text as created_at
      from strategies
      order by priority asc, confidence desc
    `;
    const events = await sql<EventRow>`
      select e.id, e.strategy_id, e.event_type, e.detail, e.created_at::text as created_at, s.name
      from pipeline_events e
      join strategies s on s.id = e.strategy_id
      order by e.id desc
      limit 12
    `;
    const byCategory = await sql<{ category: string; n: number }>`
      select category, count(*)::int as n from strategies group by category order by n desc
    `;
    const byStatus = await sql<{ status: string; n: number }>`
      select status, count(*)::int as n from strategies group by status
    `;
    const byFamily = await sql<{ family: string; n: number }>`
      select family, count(*)::int as n from strategies group by family order by n desc
    `;
    const harvest = await sql<HarvestRow>`
      select id, month, channel, scanned, kept, spam, highlight, notes
      from harvest_log
      order by month desc
    `;
    return { strategies, events, byCategory, byStatus, byFamily, harvest };
  },
);

export const getStrategy = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.number() }))
  .handler(async ({ data }) => {
    const sql = await getSql();
    const rows = await sql<StrategyRow>`
      select id, slug, name, name_en, category, subcategory, status, priority,
             confidence, source_lang, source_date, github_url, stars, edge_type,
             family, paper_ready, fee_sensitive, summary, mechanism, risks, orbit_layer,
             next_action, created_at::text as created_at
      from strategies where id = ${data.id}
    `;
    const strategy = rows[0];
    if (!strategy) return null;
    const notes = await sql<NoteRow>`
      select id, strategy_id, body, created_at::text as created_at
      from strategy_notes where strategy_id = ${data.id} order by id desc
    `;
    const evaluations = await sql<EvalRow>`
      select id, strategy_id, verdict, score, body, created_at::text as created_at
      from evaluations where strategy_id = ${data.id} order by id desc
    `;
    const events = await sql<EventRow>`
      select id, strategy_id, event_type, detail, created_at::text as created_at
      from pipeline_events where strategy_id = ${data.id} order by id desc
    `;
    const scores = scoreOf(strategy.slug);
    return {
      strategy,
      notes,
      evaluations,
      events,
      scores,
      orbit: scores ? composite(scores) : 0,
      kernel: KERNEL_CODE[strategy.family] ?? "",
    };
  });

export const updateStrategyStatus = createServerFn({ method: "POST" })
  .validator(
    z.object({
      id: z.number(),
      status: z.enum([
        "catalogued",
        "ai_reading",
        "evaluated",
        "queued_backtest",
        "paper",
        "archived",
      ]),
      priority: z.number().int().min(1).max(5).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const sql = await getSql();
    if (data.priority != null) {
      await sql`
        update strategies set status = ${data.status}, priority = ${data.priority}
        where id = ${data.id}
      `;
    } else {
      await sql`update strategies set status = ${data.status} where id = ${data.id}`;
    }
    await sql`
      insert into pipeline_events (strategy_id, event_type, detail)
      values (${data.id}, ${data.status}, ${"状态更新"})
    `;
    return { ok: true };
  });

export const addNote = createServerFn({ method: "POST" })
  .validator(
    z.object({
      id: z.number(),
      body: z.string().min(1).max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const sql = await getSql();
    await sql`
      insert into strategy_notes (strategy_id, body) values (${data.id}, ${data.body})
    `;
    await sql`
      insert into pipeline_events (strategy_id, event_type, detail)
      values (${data.id}, ${"note"}, ${"新增评估笔记"})
    `;
    return { ok: true };
  });

export const listHarvest = createServerFn({ method: "GET" }).handler(
  async () => {
    const sql = await getSql();
    return sql<HarvestRow>`
      select id, month, channel, scanned, kept, spam, highlight, notes
      from harvest_log
      order by month desc
    `;
  },
);

export const listSources = createServerFn({ method: "GET" }).handler(
  async () => {
    const sql = await getSql();
    return sql<SourceRow>`
      select id, name, kind, url, coverage, notes, priority
      from data_sources
      order by priority asc, id asc
    `;
  },
);
