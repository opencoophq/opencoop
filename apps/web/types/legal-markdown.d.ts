// The legal texts in src/content/legal/*.<locale>.md are imported as raw strings
// (webpack `asset/source`, see next.config.js; jest-md-transform.js in tests).
// The patterns name the locale so they are more specific than the `*.md` MDX
// component typings that other workspace packages bring in.
declare module '*.nl.md' {
  const content: string;
  export default content;
}
declare module '*.en.md' {
  const content: string;
  export default content;
}
declare module '*.fr.md' {
  const content: string;
  export default content;
}
declare module '*.de.md' {
  const content: string;
  export default content;
}
