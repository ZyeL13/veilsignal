// VeilSignal — HTTP server (Node http only, no framework).
// Serves frontend/dist if present + the JSON API. Port PORT (default 5174).
// Mode is LOCAL unless the process was started with real T3N env keys —
// this build ships LOCAL only; see src/t3/client.ts for the real path.
// No strategy config value is ever returned or logged by any endpoint.

import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { LocalT3, InvokeError403, canonicalContractName } from "./simulator.ts";
import { DEMO_CONFIG, FIXTURES, PUBLIC_METADATA, CONTRACT_VERSION, fixtureFor } from "./fixtures.ts";
import { SUPPORTED_SYMBOLS } from "./strategy.ts";
import { PaperBook } from "./paper.ts";

export const SDK_VERSION = "5.44.1";
export const EXEC_RATE_LIMIT = 10; // executions per minute per IP
export const RATE_WINDOW_MS = 60_000;

export interface DemoState {
  t3: LocalT3;
  creatorDid: string;
  subscriberDid: string;
  subscriberAgentDid: string;
  contractId: string;
  contractNumericId: number;
  paper: PaperBook;
}

/** Bootstrap the demo: creator + subscriber identities, contract, map, config, grant. */
export function createDemoState(): DemoState {
  const t3 = new LocalT3();
  const creatorDid = t3.connect("creator").did;
  const subscriberDid = t3.connect("subscriber").did;
  const subscriberAgentDid = t3.connect("subscriber-agent").did;
  const { name, contract_id } = t3.registerContract(creatorDid, {});
  t3.createConfigMap(creatorDid, contract_id);
  // Config is stored through the contract's self-only store-config.
  t3.execute({ callerDid: creatorDid, contractId: name, functionName: "store-config", input: { ...DEMO_CONFIG } });
  t3.grant({
    ownerDid: creatorDid,
    granteeDid: subscriberAgentDid,
    functionName: "evaluate-strategy",
    contractId: name,
  });
  return {
    t3,
    creatorDid,
    subscriberDid,
    subscriberAgentDid,
    contractId: name,
    contractNumericId: contract_id,
    paper: new PaperBook(),
  };
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(data);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("invalid JSON body");
  }
}

function clientIp(req: IncomingMessage): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd) return fwd.split(",")[0].trim();
  return req.socket.remoteAddress ?? "unknown";
}

/** In-memory execution rate limiter: 10 / min / IP. */
export class ExecRateLimiter {
  private hits = new Map<string, number[]>();
  check(ip: string, now = Date.now()): boolean {
    const list = (this.hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
    if (list.length >= EXEC_RATE_LIMIT) {
      this.hits.set(ip, list);
      return false;
    }
    list.push(now);
    this.hits.set(ip, list);
    return true;
  }
}

/**
 * Reusable request handler (API + static frontend). Extracted from
 * createServer so a serverless entry (api/index.ts on Vercel) can reuse
 * the exact same routes, validation, rate limiting and sanitized errors.
 * The handler owns its own ExecRateLimiter instance.
 */
export function createRequestHandler(
  state: DemoState,
  opts: { distDir?: string } = {},
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const limiter = new ExecRateLimiter();
  const distDir =
    opts.distDir ?? join(fileURLToPath(new URL(".", import.meta.url)), "..", "frontend", "dist");

  return async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;

      if (req.method === "GET" && path === "/api/status") {
        sendJson(res, 200, {
          mode: "local",
          sdkVersion: SDK_VERSION,
          contractVersion: CONTRACT_VERSION,
          contractId: state.contractId,
          creatorDid: state.creatorDid,
          modeNote:
            "LOCAL SIMULATION — not T3N evidence. Real T3N mode requires claimed API keys; see docs/PROOF.md.",
        });
        return;
      }

      if (req.method === "GET" && path === "/api/strategies") {
        const granted = state.t3.hasGrant(state.subscriberAgentDid, state.contractId, "evaluate-strategy");
        sendJson(res, 200, {
          mode: "local",
          strategies: [
            {
              ...PUBLIC_METADATA,
              contractId: state.contractId,
              creatorDid: state.creatorDid,
              availability: "available",
              subscriberAccess: granted ? "granted" : "not_granted",
              subscriberAgentDid: state.subscriberAgentDid,
            },
          ],
        });
        return;
      }

      if (req.method === "GET" && path === "/api/config-status") {
        sendJson(res, 200, {
          configured: state.t3.hasConfig(state.creatorDid),
          version: state.t3.getConfigVersion(state.creatorDid),
        });
        return;
      }

      if (req.method === "GET" && path === "/api/audit") {
        sendJson(res, 200, { mode: "local", entries: state.t3.getActivityLog() });
        return;
      }

      if (req.method === "GET" && path === "/api/paper") {
        sendJson(res, 200, state.paper.publicView(state.subscriberDid));
        return;
      }

      if (req.method === "POST" && path === "/api/paper/reset") {
        state.paper.reset(state.subscriberDid);
        sendJson(res, 200, state.paper.publicView(state.subscriberDid));
        return;
      }

      if (req.method === "POST" && path === "/api/grant") {
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const fn = typeof body.functionName === "string" ? body.functionName : "evaluate-strategy";
        if (!["evaluate-strategy", "get-execution-summary", "validate-subscription"].includes(fn)) {
          sendJson(res, 400, { error: "invalid functionName" });
          return;
        }
        state.t3.grant({
          ownerDid: state.creatorDid,
          granteeDid: state.subscriberAgentDid,
          functionName: fn,
          contractId: state.contractId,
        });
        sendJson(res, 200, { granted: true, functionName: fn, granteeDid: state.subscriberAgentDid, mode: "local" });
        return;
      }

      if (req.method === "POST" && path === "/api/revoke") {
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const fn = typeof body.functionName === "string" ? body.functionName : "evaluate-strategy";
        const { revoked } = state.t3.revoke({
          ownerDid: state.creatorDid,
          granteeDid: state.subscriberAgentDid,
          functionName: fn,
          contractId: state.contractId,
        });
        sendJson(res, 200, { revoked, functionName: fn, granteeDid: state.subscriberAgentDid, mode: "local" });
        return;
      }

      if (req.method === "POST" && path === "/api/execute") {
        const ip = clientIp(req);
        if (!limiter.check(ip)) {
          sendJson(res, 429, { error: "rate limit exceeded: max 10 executions per minute" });
          return;
        }
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const symbol = body.symbol;
        if (typeof symbol !== "string" || !(SUPPORTED_SYMBOLS as readonly string[]).includes(symbol)) {
          sendJson(res, 400, { error: "invalid market data: unknown symbol" });
          return;
        }
        if (body.fixture !== undefined && body.fixture !== symbol) {
          sendJson(res, 400, { error: "invalid market data: fixture must match symbol" });
          return;
        }
        const candles = fixtureFor(symbol);
        const lastClose = candles[candles.length - 1].c;
        let result: unknown;
        try {
          result = state.t3.agentInvoke({
            agentDid: state.subscriberAgentDid,
            contractId: state.contractId,
            functionName: "evaluate-strategy",
            piiDid: state.creatorDid,
            input: { symbol, candles },
          });
        } catch (err) {
          if (err instanceof InvokeError403) {
            sendJson(res, 403, { error: "function_not_delegated", mode: "local" });
            return;
          }
          throw err;
        }
        const r = result as { signal: "BUY" | "SELL" | "HOLD"; execution_id: string; timestamp_ms: number };
        const paper = state.paper.applySignal({
          did: state.subscriberDid,
          symbol,
          signal: r.signal,
          price: lastClose,
          ts: r.timestamp_ms,
          executionId: r.execution_id,
        });
        sendJson(res, 200, { mode: "local", result, paper, fixture: symbol });
        return;
      }

      // Static frontend (if built) — everything else falls through to index.html.
      if (req.method === "GET" && !path.startsWith("/api/")) {
        const rel = path === "/" ? "index.html" : normalize(path).replace(/^\/+/, "");
        const file = join(distDir, rel);
        if (!file.startsWith(distDir)) {
          sendJson(res, 403, { error: "forbidden" });
          return;
        }
        try {
          const st = await stat(file);
          if (st.isFile()) {
            const data = await readFile(file);
            res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
            res.end(data);
            return;
          }
        } catch {
          // fall through to index.html
        }
        try {
          const index = await readFile(join(distDir, "index.html"));
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(index);
          return;
        } catch {
          sendJson(res, 404, { error: "frontend not built yet (frontend/dist missing)" });
          return;
        }
      }

      sendJson(res, 404, { error: "not found" });
    } catch (err) {
      // Sanitized: never echo input or internal detail.
      const msg = err instanceof Error ? err.message : "internal error";
      const safe =
        msg === "invalid market data" || msg === "insufficient data" || msg === "no strategy configured"
          ? msg
          : "internal error";
      sendJson(res, 500, { error: safe });
    }
  };
}

/** Node http server wrapping the shared request handler (local dev / npm start). */
export function createServer(state: DemoState, opts: { distDir?: string } = {}) {
  return createHttpServer(createRequestHandler(state, opts));
}

export function startServer(port: number): ReturnType<typeof createServer> {
  const state = createDemoState();
  const server = createServer(state);
  server.listen(port, () => {
    // Log only non-sensitive identifiers.
    console.log(`VeilSignal backend listening on http://localhost:${port} (mode=local, contract=${state.contractId})`);
  });
  return server;
}

// Run standalone: `node src/server.ts` (tsx) or via npm start.
const invokedAsMain =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("server.ts") || process.argv[1].endsWith("server.js"));
if (invokedAsMain) {
  const port = Number(process.env.PORT ?? 5174);
  startServer(port);
}
