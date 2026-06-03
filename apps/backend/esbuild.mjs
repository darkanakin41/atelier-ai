import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { rmSync } from "node:fs";

rmSync(fileURLToPath(new URL("dist", import.meta.url)), { recursive: true, force: true });

// Bundle our own source (including the @atelier/shared workspace package, which
// is published as raw TypeScript) into the output, while leaving node_modules
// dependencies external — they're resolved at runtime from a hoisted install.
const sharedEntry = fileURLToPath(
  new URL("../../packages/shared/src/index.ts", import.meta.url),
);

await build({
  entryPoints: ["src/index.ts", "src/db/migrate.ts"],
  outdir: "dist",
  outbase: "src",
  platform: "node",
  format: "esm",
  target: "node22",
  bundle: true,
  packages: "external",
  plugins: [
    {
      name: "inline-shared",
      setup(b) {
        b.onResolve({ filter: /^@atelier\/shared$/ }, () => ({ path: sharedEntry }));
      },
    },
  ],
});
