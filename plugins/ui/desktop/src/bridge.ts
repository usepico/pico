// Imports nothing, as main/preload.ts is loaded into every page whole.
export const bridge = "picoDesktop";
export const chooseFolderChannel = "pico:choose-folder";
export const openFileChannel = "pico:open-file";
export const closeWindowChannel = "pico:close-window";

// Whether the window of a platform has no title bar of its own and draws the system's window buttons
// over the page, which then leaves their room free at the start of its strip and drags the window by it.
export const hasOverlayTitleBar = (platform: string) => platform === "darwin";
export const titleBarAttribute = "data-title-bar";
