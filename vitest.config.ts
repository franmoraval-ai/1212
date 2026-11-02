import path from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "jsdom",
    restoreMocks: true,
    clearMocks: true,
    include: [
      "**/*.{test,spec}.?(c|m)[jt]s?(x)",
      "src/supabase/__checks__/**/*.tsx",
    ],
    exclude: [
      "**/.git/**",
      "**/node_modules/**",
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
})
