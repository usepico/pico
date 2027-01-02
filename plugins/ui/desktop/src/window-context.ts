// What pico.app's loader passes the default export of a main.js, the window code of a page or the app's own copy.
export interface WindowContext {
  // The folder of the main.js, where its preload.cjs is.
  readonly dir: string;
  // Set only for the app's copy, and then the id of the page whose main.js did not load.
  readonly failed?: string;
}
