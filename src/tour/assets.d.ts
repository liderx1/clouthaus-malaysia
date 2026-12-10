// The tour's stylesheet is bundled as text (scripts/build-map.mjs) and put in the page by src/tour/tour.js.
declare module '*.css' {
  const css: string;
  export default css;
}
