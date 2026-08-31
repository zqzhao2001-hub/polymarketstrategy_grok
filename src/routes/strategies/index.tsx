import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { CatalogByFamily, CatalogByMarket } from "@/components/strategy-catalog";
import { listStrategies } from "@/lib/server/orbit";
import { Input } from "@/components/ui/input";
import { FAMILY_LABEL } from "@/lib/labels";
import { FAMILIES, MARKETS } from "@/lib/taxonomy";

export const Route = createFileRoute("/strategies/")({
  loader: () => listStrategies(),
  component: StrategiesPage,
});

function StrategiesPage() {
  const data = Route.useLoaderData();
  const [axis, setAxis] = useState<"market" | "family">("market");
  const [market, setMarket] = useState("all");
  const [family, setFamily] = useState("all");
  const [qtext, setQtext] = useState("");

  const rows = useMemo(() => {
    return data.filter((s) => {
      if (market !== "all" && s.category !== market) return false;
      if (family !== "all" && s.family !== family) return false;
      if (!qtext.trim()) return true;
      const t = qtext.toLowerCase();
      return (
        s.name.toLowerCase().includes(t) ||
        s.name_en.toLowerCase().includes(t) ||
        s.summary.toLowerCase().includes(t) ||
        s.family.toLowerCase().includes(t)
      );
    });
  }, [data, market, family, qtext]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">策略池</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          两套目录：左边按 Polymarket 板块，右边按怎么赚钱。同一条策略会同时出现在市场和类型里。
        </p>
      </header>

      <div className="flex h-11 w-fit rounded-full border border-border p-1">
        <button
          type="button"
          onClick={() => setAxis("market")}
          className={
            axis === "market"
              ? "rounded-full bg-accent px-4 text-sm font-medium text-accent-fg"
              : "rounded-full px-4 text-sm text-muted hover:text-fg"
          }
        >
          按市场
        </button>
        <button
          type="button"
          onClick={() => setAxis("family")}
          className={
            axis === "family"
              ? "rounded-full bg-accent px-4 text-sm font-medium text-accent-fg"
              : "rounded-full px-4 text-sm text-muted hover:text-fg"
          }
        >
          按策略
        </button>
      </div>

      <Input
        placeholder="搜索名称或摘要…"
        value={qtext}
        onChange={(e) => setQtext(e.target.value)}
        className="md:max-w-sm"
      />

      <div className="space-y-2">
        <p className="text-xs text-subtle">市场</p>
        <div className="flex flex-wrap gap-2">
          <Chip active={market === "all"} onClick={() => setMarket("all")} label="全部" />
          {MARKETS.filter((m) => data.some((s) => s.category === m.key)).map((m) => {
            const n = data.filter((s) => s.category === m.key).length;
            return (
              <Chip
                key={m.key}
                active={market === m.key}
                onClick={() => setMarket(m.key)}
                label={`${m.label} ${n}`}
              />
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-xs text-subtle">策略类型</p>
        <div className="flex flex-wrap gap-2">
          <Chip active={family === "all"} onClick={() => setFamily("all")} label="全部" />
          {FAMILIES.filter((f) => data.some((s) => s.family === f.key)).map((f) => (
            <Chip
              key={f.key}
              active={family === f.key}
              onClick={() => setFamily(f.key)}
              label={FAMILY_LABEL[f.key]}
            />
          ))}
        </div>
      </div>

      {axis === "market" ? <CatalogByMarket list={rows} /> : <CatalogByFamily list={rows} />}
      <p className="text-xs text-subtle">{rows.length} 条符合筛选</p>
    </div>
  );
}

function Chip({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "h-11 rounded-full bg-accent px-3 text-xs font-medium text-accent-fg"
          : "h-11 rounded-full border border-border px-3 text-xs text-muted hover:text-fg"
      }
    >
      {label}
    </button>
  );
}
