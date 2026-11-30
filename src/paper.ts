// VeilSignal — paper trading (SIMULATED only).
// No live exchange orders, no real funds. Every result carries simulated: true.
// Sizing: BUY spends 10% of current cash (max_position_bps 1000 of the demo
// config, applied as a fixed 10% rule here — labelled in the result).

export interface Position {
  qty: number;
  avgPrice: number;
}

export interface Trade {
  ts: number;
  executionId: string;
  symbol: string;
  action: "BUY" | "SELL";
  qty: number;
  price: number;
  pnl: number | null;
}

export interface Portfolio {
  did: string;
  cash: number;
  positions: Record<string, Position>;
  lastPrice: Record<string, number>;
  trades: Trade[];
  equityHistory: Array<{ ts: number; equity: number }>;
  peakEquity: number;
}

export interface PaperResult {
  simulated: true;
  action: "BUY" | "SELL" | "HOLD";
  qty: number;
  price: number;
  pnl: number | null;
  cash: number;
  position: Position | null;
  equity: number;
  drawdown_bps: number;
}

export const STARTING_CASH = 10000;
export const BUY_FRACTION = 0.1; // 10% of cash per BUY (= 1000 bps)

export class PaperBook {
  private books = new Map<string, Portfolio>();

  getPortfolio(did: string): Portfolio {
    let p = this.books.get(did);
    if (!p) {
      p = {
        did,
        cash: STARTING_CASH,
        positions: {},
        lastPrice: {},
        trades: [],
        equityHistory: [],
        peakEquity: STARTING_CASH,
      };
      this.books.set(did, p);
    }
    return p;
  }

  reset(did: string): Portfolio {
    this.books.delete(did);
    return this.getPortfolio(did);
  }

  applySignal(opts: {
    did: string;
    symbol: string;
    signal: "BUY" | "SELL" | "HOLD";
    price: number;
    ts: number;
    executionId: string;
  }): PaperResult {
    const p = this.getPortfolio(opts.did);
    const price = opts.price;
    if (!Number.isFinite(price) || price <= 0) throw new Error("invalid market data");
    p.lastPrice[opts.symbol] = price;

    let action: "BUY" | "SELL" | "HOLD" = "HOLD";
    let qty = 0;
    let pnl: number | null = null;

    if (opts.signal === "BUY") {
      const spend = p.cash * BUY_FRACTION;
      if (spend > 0) {
        qty = spend / price;
        const prev = p.positions[opts.symbol];
        if (prev) {
          const totalQty = prev.qty + qty;
          prev.avgPrice = (prev.avgPrice * prev.qty + price * qty) / totalQty;
          prev.qty = totalQty;
        } else {
          p.positions[opts.symbol] = { qty, avgPrice: price };
        }
        p.cash -= spend;
        p.trades.push({ ts: opts.ts, executionId: opts.executionId, symbol: opts.symbol, action: "BUY", qty, price, pnl: null });
        action = "BUY";
      }
    } else if (opts.signal === "SELL") {
      const prev = p.positions[opts.symbol];
      if (prev && prev.qty > 0) {
        qty = prev.qty;
        pnl = (price - prev.avgPrice) * qty;
        p.cash += price * qty;
        delete p.positions[opts.symbol];
        p.trades.push({ ts: opts.ts, executionId: opts.executionId, symbol: opts.symbol, action: "SELL", qty, price, pnl });
        action = "SELL";
      }
    }

    const equity = this.equity(p);
    if (equity > p.peakEquity) p.peakEquity = equity;
    p.equityHistory.push({ ts: opts.ts, equity });
    const drawdownBps = p.peakEquity > 0 ? Math.max(0, ((p.peakEquity - equity) / p.peakEquity) * 10000) : 0;

    return {
      simulated: true,
      action,
      qty,
      price,
      pnl,
      cash: p.cash,
      position: p.positions[opts.symbol] ? { ...p.positions[opts.symbol] } : null,
      equity,
      drawdown_bps: drawdownBps,
    };
  }

  equity(p: Portfolio): number {
    let value = p.cash;
    for (const [symbol, pos] of Object.entries(p.positions)) {
      const px = p.lastPrice[symbol];
      if (px !== undefined) value += pos.qty * px;
    }
    return value;
  }

  /** Public, leak-free view of a portfolio (no config, no keys). */
  publicView(did: string): {
    simulated: true;
    did: string;
    cash: number;
    positions: Record<string, Position>;
    trades: Trade[];
    equity: number;
    peakEquity: number;
    drawdown_bps: number;
  } {
    const p = this.getPortfolio(did);
    const equity = this.equity(p);
    return {
      simulated: true,
      did,
      cash: p.cash,
      positions: Object.fromEntries(Object.entries(p.positions).map(([k, v]) => [k, { ...v }])),
      trades: p.trades.map((t) => ({ ...t })),
      equity,
      peakEquity: p.peakEquity,
      drawdown_bps: p.peakEquity > 0 ? Math.max(0, ((p.peakEquity - equity) / p.peakEquity) * 10000) : 0,
    };
  }
}
