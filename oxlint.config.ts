import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, "dist/**", ".cloudflare/**"],
  rules: {
    // Temporarily off: enabled one at a time in the commits that follow.
    curly: "off",
    "typescript/array-type": "off",
    "import/consistent-type-specifier-style": "off",
    "typescript/no-non-null-assertion": "off",
    "unicorn/numeric-separators-style": "off",
    "typescript/no-unsafe-type-assertion": "off",
    "unicorn/consistent-function-scoping": "off",
    "no-promise-executor-return": "off",
    "unicorn/no-hex-escape": "off",
    "typescript/no-unnecessary-type-assertion": "off",
    "quality/no-chained-type-assertions": "off",
    "typescript/no-misused-promises": "off",
    "@nkzw/no-instanceof": "off",
    "react/incompatible-library": "off",
    "unicorn/prefer-string-replace-all": "off",
    "no-control-regex": "off",
    "quality/no-array-filter-map": "off",
    "unicorn/catch-error-name": "off",
    "typescript/only-throw-error": "off",
    "typescript/no-unsafe-call": "off",
  },
});
