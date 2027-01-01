import type * as Effect from "effect/Effect";
import type { Page } from "playwright";

// What a plugin's pictures may use of the run. The home, daemon and app are shared by every plugin of one run;
// files are per plugin, so another plugin's files never show in its pictures. The sessions list shows the
// sessions of all plugins of the run, so a picture of it is not stable until its plugin gets a home of its own.
export interface Scene {
  // Writes a file of the demo workspace's project, such as a file that a mention in the message field lists.
  readonly file: (relative: string, text: string) => Effect.Effect<void>;
  // Writes a file that is not text, such as a picture.
  readonly bytes: (relative: string, data: Uint8Array) => Effect.Effect<void>;
  // Sends the message to the session with this id, which the first call makes in the demo workspace, and
  // waits until its run has ended. Call again for the next turn of the conversation. The test model answers
  // as test/pico.ts says, such as with asking(...).
  readonly chat: (session: string, message: string) => Effect.Effect<void>;
}

export interface Mark {
  // The element the number sits on the top left corner of.
  readonly on: string;
  readonly label: string;
}

export interface Shot {
  // The picture is plugins/<plugin>/docs/<name>.png.
  readonly name: string;
  // The session the window shows for the picture, made by the plugin's prepare.
  readonly session: string;
  // Steps the real window needs before the picture, such as a click or typing.
  readonly act?: (page: Page) => Promise<void>;
  // The picture waits until this element shows.
  readonly wait: string;
  // The picture is taken with the pointer on this element, for what shows only while the pointer is on it.
  // Without it the pointer is moved out of the window.
  readonly hover?: string;
  // The picture holds the elements these selectors match, and the space between them.
  readonly shoot: ReadonlyArray<string>;
  readonly marks?: ReadonlyArray<Mark>;
  // Pixels of the page around the elements, 12 when absent. 0 cuts the picture at the elements, for one
  // whose neighbors would show in part, and a negative number cuts into them.
  readonly space?: number;
}

export interface PluginShots {
  // The directory under plugins/.
  readonly plugin: string;
  readonly prepare: (scene: Scene) => Effect.Effect<void>;
  readonly shots: ReadonlyArray<Shot>;
}

export const pictureOf = (plugin: string, name: string) => `plugins/${plugin}/docs/${name}.png`;

// The selector limited to the conversation of one session. A session that was open before keeps its
// conversation in the page until the window has switched, so an unscoped selector may match that one.
export const inSession = (session: string, selector: string) =>
  `section[aria-label="Session ${session}"] ${selector}`;
