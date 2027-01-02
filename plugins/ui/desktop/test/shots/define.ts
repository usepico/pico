import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { Page } from "playwright";
import type { Files } from "../user-plugins.ts";

export interface Workspace {
  // Writes a file of the workspace's project, such as a file that a mention in the message field lists.
  readonly file: (relative: string, text: string) => Effect.Effect<void>;
  // Writes a file that is not text, such as a picture.
  readonly bytes: (relative: string, data: Uint8Array) => Effect.Effect<void>;
  // Makes the session with this id in the workspace, with no entries, for a plugin that writes them itself
  // with pico/transcript/write. send and chat make it too.
  readonly create: (session: string) => Effect.Effect<void>;
  // Sends the message to the session with this id, which the first call makes in the workspace, without
  // waiting for its run. The test model answers as test/pico.ts says, such as with holding(...) to leave the
  // run open.
  readonly send: (session: string, message: string) => Effect.Effect<void>;
  // Like send, and waits until the run has ended. Call again for the next turn of the conversation. The test
  // model answers as test/pico.ts says, such as with asking(...).
  readonly chat: (session: string, message: string) => Effect.Effect<void>;
}

// What a plugin's pictures may use of the run. Plugins with the default home share one home, daemon and app;
// files are per plugin, so another plugin's files never show in its pictures. What the app lists from the
// home, such as sessions, jobs, automations, phones and settings, is that of every plugin of the home, and
// adding a plugin changes it, so a picture of such a list needs `home: "own"`. file, bytes, send and chat work
// in the workspace "demo", which the first of them makes; another workspace exists once a plugin asks for it
// with `workspace`.
export interface Scene extends Workspace {
  // Calls an action of the daemon the way a script outside the window does, and answers its output.
  readonly call: (action: string, input: Schema.Json) => Effect.Effect<unknown>;
  readonly workspace: (name: string) => Effect.Effect<Workspace>;
  // Makes the page read this time, in milliseconds since the epoch, as "now" for every picture of the plugin,
  // so that a time the app draws from the clock, such as "3h" or how long a job has run, comes out the same in
  // every run. Rows and jobs keep the times of their real writes, so pick a time in the middle of the label's
  // step after the moment that matters, which `prepare` finds by reading the time it wants to be relative to.
  // Needs `home: "own"`.
  readonly clock: (now: number) => Effect.Effect<void>;
}

export interface Mark {
  // The element the number sits on the top left corner of.
  readonly on: string;
  readonly label: string;
}

export interface Limit {
  readonly width?: number;
  readonly height?: number;
}

export interface Shot {
  // The picture is plugins/<plugin>/docs/<name>.png.
  readonly name: string;
  // The session the window shows for the picture, made by the plugin's prepare. A picture that is not of a
  // conversation leaves it out and gets the window as the previous picture left it, with `act` to open its page.
  readonly session?: string;
  // The Sessions list of the window is open for the picture, without a session opened from it.
  readonly list?: true;
  // Steps the real window needs before the picture, such as a click or typing.
  readonly act?: (page: Page) => Promise<void>;
  // The picture waits until this element shows.
  readonly wait: string;
  // The picture holds the elements these selectors match, and the space between them.
  readonly shoot: ReadonlyArray<string>;
  // The Linux runner draws a classic scrollbar in every scrolling area of the picture. Set this to leave them
  // out: the settings page and the session list came out with a stray pixel in about one launch in three while
  // they showed one.
  readonly withoutScrollbars?: true;
  readonly marks?: ReadonlyArray<Mark>;
  // Pixels of the page around the elements, 12 when absent. 0 cuts the picture at the elements, for one
  // whose neighbors would show in part.
  readonly margin?: number;
  // The picture ends this many CSS pixels from its top left corner at the most, to leave out the empty part
  // of an element that fills the window.
  readonly limit?: Limit;
}

interface Definition {
  // The directory under plugins/.
  readonly plugin: string;
  readonly prepare: (scene: Scene) => Effect.Effect<void>;
  readonly shots: ReadonlyArray<Shot>;
}

// Files of user plugins in the home's user/plugins/, by folder, and lines of its pico.toml.
interface OwnHome {
  // A daemon, home and app of the plugin's own: about 15 seconds more, and its data and any app-wide
  // change it makes, such as a theme, stay out of every other plugin's pictures.
  readonly home: "own";
  readonly plugins?: Readonly<Record<string, Files>>;
  readonly toml?: string;
  // Starts the daemon restricted, after these failed normal starts.
  readonly restricted?: ReadonlyArray<Record<string, unknown>>;
}

export type PluginShots =
  | (Definition & { readonly home?: "shared" })
  | (Definition &
      OwnHome & {
        // The window's size in CSS pixels, 1200 by 800 when left out.
        readonly size?: { readonly width: number; readonly height: number };
        // The pictures are of the page the daemon built for the phone, in a window of 390 by 844 CSS pixels
        // with the touch input of a phone and the bridge of the iOS app answered by a stand-in, not of the
        // desktop window. It shows the page as the phone's web view does, without the parts iOS draws around
        // it. `size` does not apply, and a shot has no `session` or `list` to open: its `act` steps make the
        // page show what the picture is of.
        readonly phone?: true;
      });

export const pictureOf = (plugin: string, name: string) => `plugins/${plugin}/docs/${name}.png`;

// The selector limited to the conversation of one session. A session that was open before keeps its
// conversation in the page until the window has switched, so an unscoped selector may match that one.
export const inSession = (session: string, selector: string) =>
  `section[aria-label="Session ${session}"] ${selector}`;

// The entries of one finished run, to write in one pico/transcript/write call: every entry of a call gets the
// same stored time, so a run written this way always reads "Worked for 1s" and its footer time is that of the
// write. `id` is the 26-character key of the user's message.
export interface Turn {
  readonly id: string;
  readonly user: string;
  readonly tool?: {
    readonly name: string;
    readonly input: Schema.Json;
    readonly result: string;
    // What pico/tools stores of an action's answer, which a plugin's view of the tool reads.
    readonly answer?: { readonly action: string; readonly output: Schema.Json };
  };
  readonly text: string;
  // Leaves out the run's end, so that its reply is not the last text of a finished run, whose footer always
  // shows the time it was written.
  readonly open?: true;
}

const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const model = { provider: "anthropic", model: "claude-fable-5" };
const modelResult = (content: ReadonlyArray<Schema.Json>) => ({
  kind: "model-result",
  data: { _tag: "Reply", model, content, stop: "end", usage, seen: 1 },
});

export const runEntries = ({ id, user, tool, text, open }: Turn) => [
  { kind: "input", key: id, data: { from: "pico/server", text: user } },
  { kind: "run-start", data: {} },
  ...(tool === undefined
    ? []
    : [
        modelResult([{ type: "call", id: `call-${id}`, name: tool.name, input: tool.input }]),
        {
          kind: "tool-result",
          data: { call: `call-${id}`, failed: false, text: tool.result, ...tool.answer },
        },
      ]),
  modelResult([{ type: "text", text }]),
  ...(open === true ? [] : [{ kind: "run-end", data: { _tag: "Done" } }]),
];
