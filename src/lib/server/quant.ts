import { createServerFn } from "@tanstack/react-start";
import { getSql } from "@/lib/db";
import { composite } from "@/lib/quant/dims";
import { SCORECARDS, type Scorecard } from "@/lib/quant/scorecards";
import type { StrategyRow } from "@/lib/server/orbit";

export type RankedStrategy = StrategyRow & {
  scores: Scorecard;
  orbit: number;
};

export const listQuantBoard = createServerFn({ method: "GET" }).handler(async () => {
  const sql = await getSql();
  const list = await sql<StrategyRow>`
    select id, slug, name, name_en, category, subcategory, status, priority,
           confidence, source_lang, source_date, github_url, stars, edge_type,
           family, paper_ready, fee_sensitive, summary, mechanism, risks, orbit_layer,
           next_action, created_at::text as created_at
    from strategies
    order by priority asc, confidence desc, id asc
  `;
  for (const [slug, sc] of Object.entries(SCORECARDS)) {
    await sql`
      insert into strategy_scorecards (
        strategy_id, net_edge, sharpness, calibration, clv, liquidity,
        atomicity, settlement, data_quality, crowding_resist, fee_fit, note
      )
      select id, ${sc.net_edge}, ${sc.sharpness}, ${sc.calibration}, ${sc.clv},
             ${sc.liquidity}, ${sc.atomicity}, ${sc.settlement}, ${sc.data_quality},
             ${sc.crowding_resist}, ${sc.fee_fit}, ${sc.note}
      from strategies where slug = ${slug}
      on conflict (strategy_id) do update set
        net_edge = excluded.net_edge,
        sharpness = excluded.sharpness,
        calibration = excluded.calibration,
        clv = excluded.clv,
        liquidity = excluded.liquidity,
        atomicity = excluded.atomicity,
        settlement = excluded.settlement,
        data_quality = excluded.data_quality,
        crowding_resist = excluded.crowding_resist,
        fee_fit = excluded.fee_fit,
        note = excluded.note
    `;
  }
  const rows: RankedStrategy[] = list
    .filter((s) => SCORECARDS[s.slug])
    .map((s) => {
      const scores = SCORECARDS[s.slug];
      return { ...s, scores, orbit: composite(scores) };
    })
    .sort((a, b) => b.orbit - a.orbit);
  return rows;
});
