import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { rmSync, readFileSync } from "node:fs";

rmSync(fileURLToPath(new URL("dist", import.meta.url)), { recursive: true, force: true });

// pg-format's lib/index.js loads its reserved-words list via a computed
// `require(__dirname + '/reserved.js')`, which esbuild can't statically
// resolve and bundle — left as-is it stays a runtime require against dist/'s
// __dirname, and dist/reserved.js is never emitted. Rewrite it to a literal
// path esbuild CAN resolve, so reserved.js gets bundled inline like everything else.
const pgFormatReservedWords = {
  name: "pg-format-reserved-words",
  setup(pluginBuild) {
    pluginBuild.onLoad({ filter: /pg-format[\\/]lib[\\/]index\.js$/ }, ({ path }) => {
      const original = readFileSync(path, "utf8");
      const target = "require(__dirname + '/reserved.js')";
      if (!original.includes(target)) {
        throw new Error(
          `pg-format's reserved-words require pattern changed (expected to find ${JSON.stringify(target)} in ${path}) — update the pg-format-reserved-words esbuild plugin`,
        );
      }
      const contents = original.replace(
        target,
        `require(${JSON.stringify(path.replace(/index\.js$/, "reserved.js"))})`,
      );
      return { contents, loader: "js" };
    });
  },
};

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
  plugins: [pgFormatReservedWords],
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
