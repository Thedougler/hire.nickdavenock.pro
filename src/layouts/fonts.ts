// The page's one typeface, self-hosted. Only the Latin subset loads for this page's text; it is preloaded, and
// `font-display: optional` means a slow connection keeps the fallback for this visit instead of swapping late, so the
// font can never shift the layout (it is cached for the next visit).
import monaLatin from "@fontsource-variable/mona-sans/files/mona-sans-latin-wght-normal.woff2?url";

const LATIN =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";

export const preload = [monaLatin];

export const fontFaces = `
@font-face{font-family:"Mona Sans Variable";font-style:normal;font-display:optional;font-weight:200 900;src:url(${monaLatin}) format("woff2-variations");unicode-range:${LATIN}}
`;
