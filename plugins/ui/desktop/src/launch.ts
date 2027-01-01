import * as Schema from "effect/Schema";
import { Launch } from "@usepico/ui-page/launch";

const LaunchJson = Schema.fromJsonString(Launch);

const launchParam = "launch";

export const scheme = "app";

// The files of a page's desktop folder that are the window's code, and which its page cannot load.
export const mainFile = "main.js";
export const preloadFile = "preload.cjs";

export const serverJsonRoute = "/server.json";

// The page of the last start that became ready and what that start made of each plugin, or 404 with a Waiting
// while there is no such page to open.
export const currentRoute = "/current.json";

// Why there is no page to open, and what to run in a terminal for one.
export interface Waiting {
  readonly why: string;
  readonly command: string | null;
}

export const pageWritten = "picoPageWritten";

// How long a window that closes or opens another page waits for the page's last writes.
export const writeLimit = "3 seconds";

// What the main process answers the page that asked for a folder.
export const FolderAnswer = Schema.Union([
  Schema.TaggedStruct("Chosen", { path: Schema.String }),
  Schema.TaggedStruct("Cancelled", {}),
  Schema.TaggedStruct("Failed", { reason: Schema.String }),
]);
export type FolderAnswer = typeof FolderAnswer.Type;

// What the main process answers the page that asked to open a file.
export const OpenAnswer = Schema.Union([
  Schema.TaggedStruct("Opened", {}),
  Schema.TaggedStruct("ShownInFolder", {}),
  Schema.TaggedStruct("Failed", { reason: Schema.String }),
]);
export type OpenAnswer = typeof OpenAnswer.Type;

export const pageUrl = (launch: Launch) =>
  `${scheme}://pico/index.html?${launchParam}=${encodeURIComponent(Schema.encodeSync(LaunchJson)(launch))}`;

export const launchIn = (search: string) =>
  Schema.decodeUnknownSync(LaunchJson)(new URLSearchParams(search).get(launchParam));
