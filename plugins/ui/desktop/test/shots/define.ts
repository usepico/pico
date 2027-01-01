import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { Page } from "playwright";

// What a plugin's pictures may use of the run. The home, daemon and app are shared by every plugin of one run;
// files are per plugin, so another plugin's files never show in its pictures. The sessions list shows the
// sessions of all plugins of the run, so a picture of it is not stable until its plugin gets a home of its own.
export interface Scene {
  // Writes a file of the demo workspace's project, such as a file that a mention in the message field lists.
  readonly file: (relative: string, text: string) => Effect.Effect<void>;
  // Writes a file that is not text, such as a picture.
  readonly bytes: (relative: string, data: Uint8Array) => Effect.Effect<void>;
  // Makes the session with this id in the demo workspace, with no entries, for a plugin that writes them itself
  // with pico/transcript/write. chat makes it too.
  readonly create: (session: string) => Effect.Effect<void>;
  // Calls an action of the daemon the way a script outside the window does, and answers its output.
  readonly call: (action: string, input: Schema.Json) => Effect.Effect<unknown>;
  // Sends the message to the session with this id, which the first call makes in the demo workspace, and
  // waits until its run has ended. Call again for the next turn of the conversation. The test model answers
  // as test/pico.ts says, such as with asking(...).
  readonly chat: (session: string, message: string) => Effect.Effect<void>;
}

export interface Limit {
  readonly width?: number;
  readonly height?: number;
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
  // The picture holds the elements these selectors match, and the space between them.
  readonly shoot: ReadonlyArray<string>;
  readonly marks?: ReadonlyArray<Mark>;
  // Pixels of the page around the elements, 12 when absent. 0 cuts the picture at the elements, for one
  // whose neighbors would show in part.
  readonly margin?: number;
  // The picture ends this many CSS pixels from its top left corner at the most, to leave out the empty part
  // of an element that fills the window.
  readonly limit?: Limit;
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
