// The two variable fonts, self-hosted. Only the Latin subsets load for this page's text; both are preloaded, and
// `font-display: optional` means a slow connection keeps the fallback for this visit instead of swapping late, so the
// fonts can never shift the layout (they are cached for the next visit).
import displayLatin from "@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-standard-normal.woff2?url";
import bodyLatin from "@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2?url";

const LATIN =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";

export const preload = [displayLatin, bodyLatin];

export const fontFaces = `
@font-face{font-family:"Bricolage Grotesque Variable";font-style:normal;font-display:optional;font-weight:200 800;font-stretch:75% 100%;src:url(${displayLatin}) format("woff2-variations");unicode-range:${LATIN}}
@font-face{font-family:"Atkinson Hyperlegible Next Variable";font-style:normal;font-display:optional;font-weight:200 800;src:url(${bodyLatin}) format("woff2-variations");unicode-range:${LATIN}}
`;
