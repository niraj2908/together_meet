import { defineConfig } from "vite";

export default defineConfig({
  envDir: false,
  build: { assetsInlineLimit: 0 },
  envPrefix: [],
  resolve: { conditions: ["source", "browser", "module", "development|production"] },
});
