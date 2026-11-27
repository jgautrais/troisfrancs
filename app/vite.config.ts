import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    paraglideVitePlugin({
      project: "./project.inlang",
      outdir: "./src/web/paraglide",
      strategy: ["globalVariable", "baseLocale"],
    }),
    svelte(),
    tailwindcss(),
  ],
  build: { outDir: "dist/web", emptyOutDir: true },
  server: {
    host: "0.0.0.0",
    proxy: { "/api": "http://localhost:3000" },
  },
});
