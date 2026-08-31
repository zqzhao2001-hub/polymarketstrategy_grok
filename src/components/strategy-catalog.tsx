import { Link } from "@tanstack/react-router";
import type { StrategyRow } from "@/lib/server/orbit";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { CATEGORY_LABEL, FAMILY_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/labels";
import { FAMILIES, MARKETS } from "@/lib/taxonomy";

function StrategyLine({ s }: { s: StrategyRow }) {
  return (
    <Link
      to="/strategies/$id"
      params={{ id: String(s.id) }}
      className="flex items-start justify-between gap-3 rounded-lg border border-border px-3 py-3 transition-colors duration-150 hover:border-accent/40 hover:bg-elevated/50"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium">{s.name}</div>
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{s.summary}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <Badge tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge>
        <span className="font-mono text-[11px] tabular-nums text-subtle">P{s.priority}</span>
      </div>
    </Link>
  );
}

export function CatalogByMarket({ list }: { list: StrategyRow[] }) {
  return (
    <div className="space-y-4">
      {MARKETS.map((m) => {
        const items = list.filter((s) => s.category === m.key);
        if (!items.length) return null;
        return (
          <Card key={m.key}>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="text-lg font-medium">{m.label}</h2>
                <p className="mt-1 text-xs text-subtle">{m.poly}</p>
              </div>
              <Badge>{items.length} 条</Badge>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted">{m.body}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {m.fits.map((f) => (
                <Badge key={f}>{FAMILY_LABEL[f]}</Badge>
              ))}
            </div>
            <div className="mt-4 space-y-2">
              {items.map((s) => (
                <StrategyLine key={s.id} s={s} />
              ))}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

export function CatalogByFamily({ list }: { list: StrategyRow[] }) {
  return (
    <div className="space-y-4">
      {FAMILIES.map((f) => {
        const items = list.filter((s) => s.family === f.key);
        if (!items.length) return null;
        return (
          <Card key={f.key}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-medium">{f.label}</h2>
                <p className="mt-1 text-xs text-subtle">
                  适合 {f.venues.map((v) => CATEGORY_LABEL[v]).join(" · ")}
                </p>
              </div>
              <Badge>{items.length} 条</Badge>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted">{f.body}</p>
            <div className="mt-4 space-y-2">
              {items.map((s) => (
                <StrategyLine key={s.id} s={s} />
              ))}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

