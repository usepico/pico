// Imports nothing, as main/preload.ts is loaded into every page whole.
export const bridge = "picoDesktop";
export const chooseFolderChannel = "pico:choose-folder";
export const openFileChannel = "pico:open-file";
export const closeWindowChannel = "pico:close-window";

// Whether the window of a platform has no title bar of its own and draws the system's window buttons
// over the page, which then leaves their room free at the start of its strip and drags the window by it.
export const hasOverlayTitleBar = (platform: string) => platform === "darwin";
export const titleBarAttribute = "data-title-bar";

// The channels between a host's page, through its preload script, and the main process.
export const roomChannels = {
  // The page asks, before its first painted frame, how wide the room at the start and at the end of its strip is.
  room: "pico:room",
  // The main process tells the page the room again, after the app's name changed or the window did.
  roomChanged: "pico:room-changed",
  // The page says whether it leaves room at the start and at the end of its strip.
  says: "pico:room-says",
  // The page says the colors that the app's page wears, whenever they change.
  colors: "pico:colors",
} as const;

// The room a page leaves in its strip for what the app draws there, in CSS pixels.
export interface Room {
  readonly start: number;
  readonly end: number;
}

// The name of the meta tag with which a page says that it leaves room, and at which ends: "start", "end" or both.
export const roomMeta = "pico-room";
