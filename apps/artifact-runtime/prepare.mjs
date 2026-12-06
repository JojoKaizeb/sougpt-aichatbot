import { build } from "vite";
import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const req = createRequire(import.meta.url),
  dir = "apps/artifact-runtime/public/vendor";
await mkdir(dir, { recursive: true });
await copyFile(
  join(dirname(req.resolve("mermaid/package.json")), "dist/mermaid.min.js"),
  dir + "/diagram.js",
);
await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir: dir,
    emptyOutDir: false,
    lib: {
      entry: "apps/artifact-runtime/react.ts",
      name: "SouReact",
      formats: ["iife"],
      fileName: () => "react.js",
    },
  },
  define: { "process.env.NODE_ENV": '"production"' },
});
