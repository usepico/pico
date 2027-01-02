// What the build of the window code makes of the app's own page: its script, and the font it wears as a data URL. The
// build provides this module to main.ts, which no test imports.
declare module "pico:layer" {
  export const script: string;
  export const font: string;
}
