// API tests: leak test (no demo config values in any response) + rate limit.
// Spins up the real server on ephemeral ports.
import test from "node:test";
import assert from "node:assert/strict";
import { createDemoState, createServer } from "../src/server.ts";
import { DEMO_CONFIG } from "../src/fixtures.ts";

const BANNED_STRINGS = [
  "fast_period",
  "slow_period",
  "vol_threshold_bps",
  "min_confidence_bps",
  "max_position_bps",
  `"fast_period":${DEMO_CONFIG.fast_period}`,
  `"vol_threshold_bps":${DEMO_CONFIG.vol_threshold_bps}`,
];

async function startServer() {
  const server = createServer(createDemoState());
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("could not bind test server");
  return { server, base: `http://127.0.0.1:${addr.port}` };
}

async function stopServer(server: ReturnType<typeof createServer>) {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function getText(base: string, path: string, init?: RequestInit) {
  const res = await fetch(`${base}${path}`, init);
  const text = await res.text();
  return { res, text };
}

test("API: status/strategies/config-status/audit/paper contain no config values", async () => {
  const { server, base } = await startServer();
  try {
    for (const path of ["/api/status", "/api/strategies", "/api/config-status", "/api/audit", "/api/paper"]) {
      const { res, text } = await getText(base, path);
      assert.equal(res.status, 200, path);
      for (const banned of BANNED_STRINGS) assert.ok(!text.includes(banned), `${path} leaked ${banned}`);
    }
    // Execute returns a minimized result + paper — still no config values.
    const { res, text } = await getText(base, "/api/execute", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ symbol: "BTC/USD" }),
    });
    assert.equal(res.status, 200);
    const body = JSON.parse(text) as { result: { signal: string } };
    assert.equal(body.result.signal, "BUY");
    for (const banned of BANNED_STRINGS) assert.ok(!text.includes(banned), `/api/execute leaked ${banned}`);
  } finally {
    await stopServer(server);
  }
});

test("API: config-status exposes only configured + version", async () => {
  const { server, base } = await startServer();
  try {
    const { res, text } = await getText(base, "/api/config-status");
    assert.equal(res.status, 200);
    const body = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), ["configured", "version"]);
    assert.equal(body.configured, true);
    assert.equal(body.version, "0.1.0");
  } finally {
    await stopServer(server);
  }
});

test("API: execute validates input; revoke -> 403; grant restores success", async () => {
  const { server, base } = await startServer();
  try {
    const bad = await getText(base, "/api/execute", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ symbol: "DOGE/USD" }),
    });
    assert.equal(bad.res.status, 400);

    const revoked = await getText(base, "/api/revoke", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ functionName: "evaluate-strategy" }),
    });
    assert.equal(revoked.res.status, 200);
    assert.equal((JSON.parse(revoked.text) as { revoked: boolean }).revoked, true);

    const denied = await getText(base, "/api/execute", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ symbol: "BTC/USD" }),
    });
    assert.equal(denied.res.status, 403);
    assert.equal((JSON.parse(denied.text) as { error: string }).error, "function_not_delegated");

    const granted = await getText(base, "/api/grant", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ functionName: "evaluate-strategy" }),
    });
    assert.equal(granted.res.status, 200);

    const ok = await getText(base, "/api/execute", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ symbol: "ETH/USD" }),
    });
    assert.equal(ok.res.status, 200);
    assert.equal((JSON.parse(ok.text) as { result: { signal: string } }).result.signal, "SELL");
  } finally {
    await stopServer(server);
  }
});

test("API: rate limit — 10 executions/min per IP, 11th is 429", async () => {
  const { server, base } = await startServer();
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const { res } = await getText(base, "/api/execute", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ symbol: "SOL/USD" }),
      });
      statuses.push(res.status);
    }
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(200));
    assert.equal(statuses[10], 429);
  } finally {
    await stopServer(server);
  }
});

test("API: audit log shows the denied execution after revoke", async () => {
  const { server, base } = await startServer();
  try {
    await getText(base, "/api/revoke", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ functionName: "evaluate-strategy" }),
    });
    await getText(base, "/api/execute", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ symbol: "BTC/USD" }),
    });
    const { text } = await getText(base, "/api/audit");
    const body = JSON.parse(text) as { entries: Array<{ outcome: string; function: string; mode: string }> };
    assert.ok(body.entries.some((e) => e.outcome === "denied" && e.function === "evaluate-strategy"));
    assert.ok(body.entries.every((e) => e.mode === "local"));
  } finally {
    await stopServer(server);
  }
});
