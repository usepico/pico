// The window's code in a page's desktop folder, which page.json lists as `code` and not as the page's own. Imports
// nothing, as the loader in pico.app is built from it.
export const mainFile = "main.js";
export const preloadFile = "preload.cjs";
// The preload script of the app's own page, which holds the name of the host and the menu of hosts.
export const layerPreloadFile = "layer-preload.cjs";
// Makes Node run main.js as a module whatever package.json lies above the home.
export const packageFile = "package.json";
