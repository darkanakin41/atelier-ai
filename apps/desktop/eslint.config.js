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
      // Default depth (2) is too shallow for our nested shortcut table rows
      // (<tr> is treated as an interactive role by aria-query, and its label
      // text sits several JSX levels deep inside <td>/<span>/<kbd>).
      "jsx-a11y/control-has-associated-label": ["error", { depth: 5 }],
    },
  },
];
