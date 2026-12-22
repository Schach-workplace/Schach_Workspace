const { defineConfig } = require("eslint/config");
const expo = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expo,
  {
    ignores: ["android/**", "ios/**", "dist/**", "node_modules/**"],
    rules: { "react-hooks/exhaustive-deps": "warn" },
  },
  {
    // Expo loads the native config plugins through Node's CommonJS loader.
    files: ["plugins/*.js"],
    languageOptions: { sourceType: "commonjs", globals: { __dirname: "readonly" } },
  },
]);
