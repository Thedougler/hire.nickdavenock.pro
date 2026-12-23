// @ts-check
// How Prettier formats the site, its scripts and its tests. gofmt formats the server; `mise run fmt` runs both, and
// .prettierignore says what stays out.
// Context7: /withastro/prettier-plugin-astro, "recommended configuration" and "astroCompressHTML"

/** @type {import("prettier").Config} */
export default {
  // The rest of the style (2-space indent, double quotes, semicolons) is Prettier's default.
  printWidth: 120,
  // package.json overrides the plugin's compiler: 0.5 crashes (SIGILL) on a CI node whose CPU has no BMI2 or AVX2.
  // Drop the override once the plugin asks for 0.6 itself.
  plugins: ["prettier-plugin-astro"],
  // The same value as compressHTML in astro.config.mjs. With another one, formatting adds spaces the visitor sees.
  astroCompressHTML: true,
  overrides: [{ files: "*.astro", options: { parser: "astro" } }],
};
