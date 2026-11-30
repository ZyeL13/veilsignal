// Paper trading tests (SIMULATED only).
import test from "node:test";
import assert from "node:assert/strict";
import { PaperBook, STARTING_CASH } from "../src/paper.ts";

const DID = "did:t3n:local-0000000000000000000000000000000000000001";

test("fresh portfolio: 10,000 cash, no positions", () => {
  const book = new PaperBook();
  const p = book.getPortfolio(DID);
  assert.equal(p.cash, STARTING_CASH);
  assert.deepEqual(p.positions, {});
  assert.deepEqual(p.trades, []);
});

test("BUY spends 10% of cash and opens a position", () => {
  const book = new PaperBook();
  const r = book.applySignal({ did: DID, symbol: "BTC/USD", signal: "BUY", price: 100, ts: 1000, executionId: "a" });
  assert.equal(r.simulated, true);
  assert.equal(r.action, "BUY");
  assert.equal(r.qty, 10); // 10% of 10,000 = 1,000 / 100
  assert.equal(r.cash, 9000);
  assert.deepEqual(r.position, { qty: 10, avgPrice: 100 });
  assert.equal(r.equity, 10000);
  assert.equal(r.pnl, null);
});

test("second BUY extends the position with a weighted average price", () => {
  const book = new PaperBook();
  book.applySignal({ did: DID, symbol: "BTC/USD", signal: "BUY", price: 100, ts: 1000, executionId: "a" });
  const r = book.applySignal({ did: DID, symbol: "BTC/USD", signal: "BUY", price: 120, ts: 2000, executionId: "b" });
  // Second buy spends 10% of 9,000 = 900 -> 7.5 units @120.
  assert.equal(r.qty, 7.5);
  assert.equal(r.cash, 8100);
  assert.ok(Math.abs((r.position?.qty ?? 0) - 17.5) < 1e-9);
  assert.ok(Math.abs((r.position?.avgPrice ?? 0) - (10 * 100 + 7.5 * 120) / 17.5) < 1e-9);
});

test("SELL closes the position and realises PnL", () => {
  const book = new PaperBook();
  book.applySignal({ did: DID, symbol: "BTC/USD", signal: "BUY", price: 100, ts: 1000, executionId: "a" });
  const r = book.applySignal({ did: DID, symbol: "BTC/USD", signal: "SELL", price: 110, ts: 2000, executionId: "b" });
  assert.equal(r.action, "SELL");
  assert.equal(r.qty, 10);
  assert.equal(r.pnl, 100); // (110-100)*10
  assert.equal(r.cash, 9000 + 1100);
  assert.equal(r.position, null);
  assert.equal(r.equity, 10100);
});

test("SELL with no position is a no-op; HOLD never trades", () => {
  const book = new PaperBook();
  const s = book.applySignal({ did: DID, symbol: "ETH/USD", signal: "SELL", price: 50, ts: 1000, executionId: "a" });
  assert.equal(s.action, "HOLD");
  assert.equal(s.qty, 0);
  assert.equal(s.cash, STARTING_CASH);
  const h = book.applySignal({ did: DID, symbol: "ETH/USD", signal: "HOLD", price: 50, ts: 2000, executionId: "b" });
  assert.equal(h.action, "HOLD");
  assert.equal(book.getPortfolio(DID).trades.length, 0);
});

test("drawdown is measured from peak equity", () => {
  const book = new PaperBook();
  book.applySignal({ did: DID, symbol: "BTC/USD", signal: "BUY", price: 100, ts: 1000, executionId: "a" });
  // Price rises to 120: equity 9,000 + 10*120 = 10,200 (new peak).
  const up = book.applySignal({ did: DID, symbol: "BTC/USD", signal: "HOLD", price: 120, ts: 2000, executionId: "b" });
  assert.equal(up.equity, 10200);
  assert.equal(up.drawdown_bps, 0);
  // Price falls to 90: equity 9,000 + 900 = 9,900; drawdown (10200-9900)/10200 = ~294bps.
  const down = book.applySignal({ did: DID, symbol: "BTC/USD", signal: "HOLD", price: 90, ts: 3000, executionId: "c" });
  assert.equal(down.equity, 9900);
  assert.ok(down.drawdown_bps > 290 && down.drawdown_bps < 300);
});

test("reset restores starting cash and clears trades", () => {
  const book = new PaperBook();
  book.applySignal({ did: DID, symbol: "BTC/USD", signal: "BUY", price: 100, ts: 1000, executionId: "a" });
  book.reset(DID);
  const p = book.getPortfolio(DID);
  assert.equal(p.cash, STARTING_CASH);
  assert.deepEqual(p.trades, []);
});

test("invalid price is rejected", () => {
  const book = new PaperBook();
  assert.throws(
    () => book.applySignal({ did: DID, symbol: "BTC/USD", signal: "BUY", price: 0, ts: 1, executionId: "x" }),
    /invalid market data/,
  );
});
