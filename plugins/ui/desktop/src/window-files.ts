// The window's code in a page's desktop folder, which page.json lists as `code` and not as the page's own. Imports
// nothing, as the loader in pico.app is built from it.
export const mainFile = "main.js";
export const preloadFile = "preload.cjs";
// Makes Node run main.js as a module whatever package.json lies above the home.
export const packageFile = "package.json";
