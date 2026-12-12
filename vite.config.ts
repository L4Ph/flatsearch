import { defineConfig } from "vite-plus";

/**
 * Strict lint: every correctness, suspicious, performance and pedantic rule is
 * on, type-aware, with the unicorn/typescript/import/promise/node plugins.
 *
 * A few rules are switched off deliberately. They are size or style
 * heuristics, not correctness, and satisfying them would obscure the data
 * structures they apply to.
 */
export default defineConfig({
  pack: {
    entry: {
      index: "src/runtime.ts",
      build: "src/core/build.ts",
      vite: "src/host/vite.ts",
      astro: "src/host/astro.ts",
      rsbuild: "src/host/rsbuild.ts",
      ui: "src/ui/index.ts",
      react: "src/react/index.tsx",
      "react/headless": "src/react/use-search.ts",
    },
    dts: true,
    format: ["esm"],
    sourcemap: true,
  },
  fmt: { ignorePatterns: ["dist/**"] },
  lint: {
    ignorePatterns: ["dist/**"],
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
      pedantic: "error",
    },
    plugins: ["typescript", "unicorn", "import", "promise", "node", "oxc"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: {
      // Requires `readonly` on every parameter type. Fires ~300 times here and
      // buys nothing at runtime.
      "typescript/prefer-readonly-parameter-types": "off",
      // Size heuristics. The files that exceed them are cohesive codecs and
      // trie readers whose structure mirrors the wire format.
      "max-lines": "off",
      "max-lines-per-function": "off",
      "max-classes-per-file": "off",
      "max-depth": "off",
      "max-dependencies": "off",
      // In-place sorts on arrays we just built are intentional; `toSorted`
      // would copy on every query.
      "unicorn/no-array-sort": "off",
      // Comments next to the code they explain are the point.
      "no-inline-comments": "off",
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    options: { typeAware: true, typeCheck: true },
    overrides: [
      {
        // React props are plain callbacks, not methods with a receiver, so
        // destructuring one is not the unbound-method bug the rule targets.
        files: ["src/react/**/*.tsx"],
        rules: { "typescript/unbound-method": "off" },
      },
      {
        // Measurement scripts. They traffic in typed-array views and ad-hoc
        // tuples, so the strict type-safety rules fire on casts that are
        // correct by construction. None of this code ships.
        files: ["research/**/*.ts"],
        rules: {
          "eslint/no-shadow": "off",
          "eslint/require-unicode-regexp": "off",
          "oxc/no-map-spread": "off",
          "typescript/no-confusing-void-expression": "off",
          "typescript/no-unsafe-argument": "off",
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/strict-boolean-expressions": "off",
          "typescript/strict-void-return": "off",
          "unicorn/consistent-function-scoping": "off",
        },
      },
    ],
  },
});
