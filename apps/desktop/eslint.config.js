import tsParser from "@typescript-eslint/parser";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";

export default [
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.ts", "**/*.test.tsx"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      "jsx-a11y": jsxA11y,
      "react-hooks": reactHooks,
    },
    rules: {
      ...reactHooks.configs["recommended-latest"].rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      // Default depth (2) is too shallow for our nested shortcut table rows
      // (<tr> is treated as an interactive role by aria-query, and its label
      // text sits several JSX levels deep inside <td>/<span>/<kbd>).
      "jsx-a11y/control-has-associated-label": ["error", { depth: 5 }],
      // "recommended-latest" bundles React Compiler-readiness rules beyond
      // rules-of-hooks/exhaustive-deps (the two #467 asked for). Fixing their
      // ~53 violations means rewriting most of our data-fetching effects and
      // ref-access patterns — real per-effect judgment, not mechanical. Off
      // for now; tracked in #508 to re-enable incrementally.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/static-components": "off",
      "react-hooks/incompatible-library": "off",
      "react-hooks/preserve-manual-memoization": "off",
    },
  },
];
