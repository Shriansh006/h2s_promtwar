import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import bun from "@igloczek/astro-bun-adapter";

export default defineConfig({
  output: "server",
  adapter: bun({ mode: "standalone" }),
  integrations: [react()],
});