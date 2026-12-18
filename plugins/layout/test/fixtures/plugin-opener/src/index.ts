import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { type Call, type Row, ViewOp } from "@usepico/ui-api";
import { UiApi } from "@usepico/ui/api";

const OpenerApi = Plugin.api("acme/opener", {
  actions: {
    list: Action.query({
      description:
        "Streams the view Opener: a button per row that opens Note 1, Note 2, Note 3 and the Inspector on the device. Logs when a subscription starts and ends.",
      stream: true,
      output: ViewOp,
    }),
  },
});

const opens: ReadonlyArray<readonly [string, Call]> = [
  ...["1", "2", "3"].map(
    (id) => [`Open ${id}`, { action: "acme/notes/note", input: { id } }] as const,
  ),
  ["Inspect", { action: "acme/tools/inspect", input: {} }],
];

const rows: ReadonlyArray<Row> = opens.map(([text, call], at) => ({
  key: text,
  order: String(at),
  node: {
    t: "Pressable",
    p: {
      onPress: { open: call },
      label: text,
      style: { paddingHorizontal: 8, paddingVertical: 4 },
      pressedStyle: { backgroundColor: "$accent" },
    },
    c: [{ t: "Text", p: { style: { fontSize: 13, color: "$primary" } }, c: [text] }],
  },
}));

const list = { action: OpenerApi.actions.list.name, input: {} };

export default Plugin.define(OpenerApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) => Effect.succeed([...views, { title: "Opener", call: list }]),
        { stage: "extend" },
      );
      yield* Hooks.on(
        UiApi.hooks.fills,
        (fills) =>
          Effect.succeed([
            ...fills,
            { slot: "pico/layout/strip-end", key: "acme/opener", call: list },
            { slot: "pico/layout/launcher", key: "acme/opener", call: list },
          ]),
        { stage: "extend" },
      );
      return {
        list: {
          run: () =>
            Effect.as(
              Effect.acquireRelease(Effect.logInfo("subscribed acme/opener/list"), () =>
                Effect.logInfo("unsubscribed acme/opener/list"),
              ),
              Stream.concat(Stream.succeed({ _tag: "Snapshot" as const, rows }), Stream.never),
            ),
        },
      };
    }),
});
