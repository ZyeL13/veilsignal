// Vercel serverless entry for /api/* — LOCAL demo mode (simulator), no keys.
//
// State is created ONCE per warm instance and reused across invocations; a
// cold start re-bootstraps it (grant pre-applied at bootstrap, so execute
// works; paper portfolio and audit log reset on cold start — see
// docs/DEPLOYMENT.md). The handler is the exact same code path as
// `node src/server.ts`, pre-bundled by scripts/build-api.mjs into
// ./server.bundle.mjs (Vercel's built-in TS compilation cannot be relied on
// for this repo's explicit `.ts` import specifiers).
//
// Vercel preserves the original request path through the /api/* rewrite in
// vercel.json, so the handler routes /api/status, /api/execute, etc. as usual.
import { createDemoState, createRequestHandler } from "./server.bundle.mjs";
import type { IncomingMessage, ServerResponse } from "node:http";

const state = createDemoState();
const handler = createRequestHandler(state);

export default function (req: IncomingMessage, res: ServerResponse): Promise<void> {
  return handler(req, res);
}
