import type { StorybookConfig } from "@storybook/react-vite";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mergeConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { changelogRecentPlugin } from "../vite-plugin-changelog";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const config: StorybookConfig = {
  stories: ["../src/**/*.stories.@(ts|tsx)"],

  framework: {
    name: "@storybook/react-vite",
    options: {},
  },

  viteFinal: async (config) =>
    mergeConfig(config, {
      plugins: [tailwindcss(), changelogRecentPlugin()],
      resolve: {
        alias: { "@": path.resolve(__dirname, "../src") },
      },
    }),

  addons: ["@storybook/addon-mcp"]
};

export default config;
