import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import {
  closePaperTrade,
  getPaperBook,
  openPaperSet,
  openPaperTrade,
  scanWeatherMarkets,
  type WeatherBucket,
  type WeatherEventScan,
} from "@/lib/server/paper";
import type { Advice } from "@/lib/quant/weather-advise";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { VizShelf } from "@/components/viz-shelf";
import { vizPaper } from "@/lib/quant/viz-adapters";

export const Route = createFileRoute("/paper")({
  loader: async () => {
    const [scan, book] = await Promise.all([scanWeatherMarkets(), getPaperBook()]);
    return { scan, book };
  },
  component: PaperPage,
});

function usd(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

function signalTone(s: string): "default" | "accent" | "ok" | "warn" | "danger" {
  if (s.includes("锁仓")) return "ok";
  if (s.includes("阶梯")) return "accent";
  if (s.includes("死")) return "warn";
  return "default";
}

function PaperPage() {
  const { scan, book } = Route.useLoaderData();
  const router = useRouter();
  const [shares, setShares] = useState(10);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  const open = book.positions.filter((p) => p.status === "open");
  const closed = book.positions.filter((p) => p.status === "closed");
  const realized = closed.reduce((a, p) => a + (p.realized_cents ?? 0), 0);

  const markOf = (marketId: string, side: string) => {
    for (const ev of scan.events) {
      const b = ev.buckets.find((x) => x.marketId === marketId);
      if (!b) continue;
      return side === "YES" ? b.yes : 1 - b.yes;
    }
    return null;
  };

  const mtm = open.reduce((a, p) => {
    const px = markOf(p.market_id, p.side);
    if (px == null) return a;
    return a + Math.round(p.shares * px * 100);
  }, 0);
  const openCost = open.reduce((a, p) => a + p.cost_cents, 0);
  const equity = book.cashCents + mtm;
  const uPnL = mtm - openCost;

  async function buy(
    ev: WeatherEventScan,
    b: WeatherBucket,
    side: "YES" | "NO",
    kernel?: string,
  ) {
    setBusy(`${b.marketId}-${side}`);
    setMsg("");
    try {
      const res = await openPaperTrade({
        data: {
          eventSlug: ev.slug,
          marketId: b.marketId,
          question: b.question,
          city: ev.city,
          side,
          shares,
          price: b.yes,
          kernel,
          strategySlug: kernel === "ladder" ? "weather-ladder-tail" : "weather-nowcast",
        },
      });
      if (!res.ok) setMsg(res.error);
      else {
        setMsg(`已模拟 ${side} ${shares} 份 · ${ev.city}`);
        await router.invalidate();
      }
    } catch {
      setMsg("下单失败");
    } finally {
      setBusy("");
    }
  }

  async function runAdvice(ev: WeatherEventScan, a: Advice) {
    if (a.action === "skip" || !a.marketIds.length) return;
    setBusy(`adv-${a.kind}`);
    setMsg("");
    try {
      if (a.action === "buy_set") {
        const legs = a.marketIds
          .map((id) => ev.buckets.find((b) => b.marketId === id))
          .filter((b): b is WeatherBucket => Boolean(b))
          .map((b) => ({
            marketId: b.marketId,
            question: b.question,
            price: b.yes,
            side: "YES" as const,
          }));
        const res = await openPaperSet({
          data: {
            eventSlug: ev.slug,
            city: ev.city,
            kernel: a.kind,
            shares: Math.max(5, Math.min(shares, a.sizeHint)),
            legs,
          },
        });
        if (!res.ok) setMsg(res.error);
        else {
          setMsg(`已模拟阶梯集合 ${res.legs} 腿`);
          await router.invalidate();
        }
      } else {
        const b = ev.buckets.find((x) => x.marketId === a.marketIds[0]);
        if (!b) setMsg("档位已消失");
        else {
          await buy(ev, b, a.action === "buy_no" ? "NO" : "YES", a.kind);
        }
      }
    } catch {
      setMsg("执行建议失败");
    } finally {
      setBusy("");
    }
  }

  async function flatten(id: number, marketId: string) {
    const px = markOf(marketId, "YES");
    if (px == null) {
      setMsg("没有最新标记价，请刷新扫描后再平仓");
      return;
    }
    setBusy(`c-${id}`);
    setMsg("");
    try {
      const res = await closePaperTrade({ data: { id, price: px } });
      if (!res.ok) setMsg(res.error);
      else {
        setMsg(`已平仓，实现 ${usd(res.realizedCents ?? 0)}`);
        await router.invalidate();
      }
    } catch {
      setMsg("平仓失败");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs uppercase tracking-[0.18em] text-subtle">
          Paper · kernels · no live orders
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">模拟盘</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
          扫描 Polymarket 当日温度档，观测用结算站 METAR（不是网格），预报用 Open-Meteo。加密
          taker 互补已关闭。
        </p>
      </header>

      <VizShelf
        docs={[
          vizPaper({
            cash: usd(book.cashCents),
            openN: open.length,
            closedN: closed.length,
            realized: usd(realized),
            positions: book.positions.map((p) => ({
              question: p.question,
              side: p.side,
              status: p.status,
              shares: p.shares,
            })),
          }),
        ]}
      />

      <Card>
        <h2 className="text-sm font-medium">30 日前向纪律</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          参数先锁：rmse=1.5°C，band=±2°，maxCost=0.85，死档阈值观测已超过。中途不改。日志先于结果。阶梯按集合单一次下完，不当成独立 YES。
        </p>
      </Card>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card>
          <div className="text-xs text-subtle">现金</div>
          <div className="mt-2 font-mono text-2xl tabular-nums">{usd(book.cashCents)}</div>
        </Card>
        <Card>
          <div className="text-xs text-subtle">权益</div>
          <div className="mt-2 font-mono text-2xl tabular-nums">{usd(equity)}</div>
        </Card>
        <Card>
          <div className="text-xs text-subtle">未实现</div>
          <div className="mt-2 font-mono text-2xl tabular-nums">{usd(uPnL)}</div>
        </Card>
        <Card>
          <div className="text-xs text-subtle">已实现</div>
          <div className="mt-2 font-mono text-2xl tabular-nums">{usd(realized)}</div>
        </Card>
      </section>

      <Card className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="text-sm font-medium">默认手数</div>
          <p className="text-xs text-subtle">内核建议会再和 sizeHint 取小。每份结算赔 $1。</p>
        </div>
        <Input
          type="number"
          min={1}
          max={200}
          value={shares}
          onChange={(e) => setShares(Math.max(1, Number(e.target.value) || 1))}
          className="w-32"
        />
      </Card>
      {msg ? <p className="text-sm text-accent">{msg}</p> : null}

      <section className="space-y-4">
        <h2 className="text-sm font-medium">活市场扫描</h2>
        {scan.events.map((ev) => (
          <CityCard
            key={ev.city}
            ev={ev}
            busy={busy}
            onBuy={(b, side) => void buy(ev, b, side)}
            onAdvice={(a) => void runAdvice(ev, a)}
          />
        ))}
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium">未平仓</h2>
        {open.length === 0 ? (
          <p className="text-sm text-subtle">还没有模拟持仓。用上方「执行内核」而不是手点买卖。</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-elevated text-xs text-subtle">
                <tr>
                  <th className="px-4 py-3 font-medium">合约</th>
                  <th className="px-4 py-3 font-medium">边</th>
                  <th className="px-4 py-3 font-medium">内核</th>
                  <th className="px-4 py-3 font-medium">份数</th>
                  <th className="px-4 py-3 font-medium">成本</th>
                  <th className="px-4 py-3 font-medium">标记</th>
                  <th className="px-4 py-3 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {open.map((p) => {
                  const px = markOf(p.market_id, p.side);
                  return (
                    <tr key={p.id} className="border-t border-border">
                      <td className="px-4 py-3">
                        <div className="font-medium">{p.city}</div>
                        <div className="max-w-md truncate text-xs text-subtle">{p.question}</div>
                      </td>
                      <td className="px-4 py-3">{p.side}</td>
                      <td className="px-4 py-3 text-xs text-muted">{p.kernel || "手动"}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">{p.shares}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">{usd(p.cost_cents)}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {px == null ? "—" : px.toFixed(3)}
                      </td>
                      <td className="px-4 py-3">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy === `c-${p.id}`}
                          onClick={() => void flatten(p.id, p.market_id)}
                        >
                          平仓
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function CityCard({
  ev,
  busy,
  onBuy,
  onAdvice,
}: {
  ev: WeatherEventScan;
  busy: string;
  onBuy: (b: WeatherBucket, side: "YES" | "NO") => void;
  onAdvice: (a: Advice) => void;
}) {
  const live = ev.advice.filter((a) => a.action !== "skip");
  return (
    <Card>
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <h3 className="text-lg font-medium">{ev.city}</h3>
          <p className="text-sm text-muted">{ev.title || ev.error}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge>
            预报 {ev.forecastHigh == null ? "—" : `${ev.forecastHigh.toFixed(1)}°C`}
          </Badge>
          <Badge>
            {ev.icao} 观测 {ev.currentTemp == null ? "—" : `${ev.currentTemp.toFixed(1)}°C`}
          </Badge>
          <Badge>{ev.hoursLeft.toFixed(1)}h</Badge>
        </div>
      </div>
      {ev.error ? <p className="mt-3 text-sm text-danger">{ev.error}</p> : null}
      {ev.advice.filter((a) => a.kind === "complement_warn").map((a) => (
        <p key={a.reason} className="mt-3 text-sm text-danger">
          {a.reason}
        </p>
      ))}
      {live.length ? (
        <ul className="mt-4 space-y-2">
          {live.map((a) => (
            <li
              key={`${a.kind}-${a.marketIds.join(",")}`}
              className="flex flex-col gap-2 rounded-lg border border-border px-3 py-3 md:flex-row md:items-center md:justify-between"
            >
              <div>
                <div className="text-sm font-medium">
                  {a.kind === "ladder" ? "阶梯集合" : a.kind === "nowcast" ? "观测锁仓" : "已死档"}
                  <span className="ml-2 font-mono text-xs text-subtle">
                    边 {(a.edge * 100).toFixed(1)}¢
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted">{a.reason}</p>
              </div>
              <Button
                size="sm"
                disabled={Boolean(busy) || !ev.slug}
                onClick={() => onAdvice(a)}
              >
                执行内核
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-subtle">当前没有过内核阈值的信号。</p>
      )}
      {ev.buckets.length ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs text-subtle">
              <tr>
                <th className="py-2 pr-3 font-medium">档位</th>
                <th className="py-2 pr-3 font-medium">YES</th>
                <th className="py-2 pr-3 font-medium">内核</th>
                <th className="py-2 font-medium">手工</th>
              </tr>
            </thead>
            <tbody>
              {ev.buckets.map((b) => (
                <tr key={b.marketId} className="border-t border-border">
                  <td className="py-2 pr-3 text-xs md:text-sm">{b.question}</td>
                  <td className="py-2 pr-3 font-mono tabular-nums">{b.yes.toFixed(3)}</td>
                  <td className="py-2 pr-3">
                    <Badge tone={signalTone(b.signal)}>{b.signal}</Badge>
                  </td>
                  <td className="py-2">
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={Boolean(busy) || !ev.slug}
                        onClick={() => onBuy(b, "YES")}
                      >
                        买YES
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={Boolean(busy) || !ev.slug}
                        onClick={() => onBuy(b, "NO")}
                      >
                        买NO
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}
