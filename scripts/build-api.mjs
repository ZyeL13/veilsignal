// Bundle src/server.ts (+ simulator / strategy / fixtures / paper) into a
// single self-contained ESM file for the Vercel serverless function.
//
// Vercel's built-in TS compilation is strict about module resolution and
// cannot be relied on for this repo's explicit `.ts` import specifiers, so
// the function runs pre-bundled JS instead. The bundle contains only the
// LOCAL simulator path — no @terminal3/t3n-sdk import, no keys.
//
// Run: `node scripts/build-api.mjs` (also run by vercel.json's buildCommand
// before deploy). Output is gitignored: api/server.bundle.mjs.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: [join(root, "src/server.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: join(root, "api/server.bundle.mjs"),
  logLevel: "info",
});
