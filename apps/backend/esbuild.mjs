import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { rmSync } from "node:fs";

rmSync(fileURLToPath(new URL("dist", import.meta.url)), { recursive: true, force: true });

// Bundle everything — our source, the @atelier/shared workspace package (raw
// TypeScript), and all node_modules deps — into self-contained files, so the
// runtime image needs no node_modules at all.
await build({
  entryPoints: ["src/index.ts", "src/db/migrate.ts"],
  outdir: "dist",
  outbase: "src",
  platform: "node",
  format: "esm",
  target: "node22",
  bundle: true,
  // pg's optional native / edge backends — not used; keep them out of the bundle.
  external: ["pg-native", "cloudflare:sockets"],
  // bundled CJS deps reference require/__dirname; provide them in the ESM output.
  banner: {
    js: [
      "import { createRequire as __cr } from 'node:module';",
      "import { fileURLToPath as __ftp } from 'node:url';",
      "import { dirname as __dn } from 'node:path';",
      "const require = __cr(import.meta.url);",
      "const __filename = __ftp(import.meta.url);",
      "const __dirname = __dn(__filename);",
    ].join("\n"),
  },
});
