// The files of a page's desktop folder that are the window's code, and which its page cannot load. Imports
// nothing, as the loader in pico.app is built from it.
export const mainFile = "main.js";
export const preloadFile = "preload.cjs";
// Makes Node run main.js as a module whatever package.json lies above the home.
export const packageFile = "package.json";
export const windowFiles = [mainFile, preloadFile, packageFile];
