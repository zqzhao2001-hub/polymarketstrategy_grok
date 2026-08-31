# Orbit · Polymarket 策略台

私人研究台：策略目录、结构套利（含互补 / NegRisk / 蕴含 / 拆合）、活盘扫描，以及给后续回测用的 Gamma / CLOB / 成交采集。

前端展示，不直接实盘。

## 页面

| 路径 | 内容 |
|---|---|
| `/` | 策略指挥台总览 |
| `/strategies` | 策略池（按市场 / 按类型） |
| `/arb` | 套利台：机制、活盘扫描、回测带 |
| `/pipeline` | 按月检索入库流水线 |
| `/quant` | 十维评测 |
| `/paper` | 天气模拟盘 |
| `/markets` | 细分市场 |
| `/sources` | 数据源探针 |

## 本地运行

```bash
npm install
npm run dev
```

默认 `http://localhost:8080`。没有 `DATABASE_URL` 时用嵌入式 PGLite；部署时配 Postgres（Neon）即可。

```bash
npm test
npm run typecheck
npm run build
```

## 套利扫描与回测带

套利台会读官方接口（无需钱包）：

- Gamma：事件 / 市场发现
- CLOB：盘口与 `prices-history`
- Data API：公开成交

采集结果写入 `tape_*` / `arb_scans` 表。加密 taker 互补一律标成理论值（同快照有边、延迟后常翻负）。

## 栈

TanStack Start · React 19 · Tailwind v4 · Postgres / PGLite

研究用，不是交易建议。
