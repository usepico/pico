import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { type Node, type Row, ViewOp } from "@usepico/ui-api";

// Device code that fails in each way a client must contain: a component that throws, and code
// that does not match the SHA-256 its node names. Had the client run the second, it would set a
// global and call acme/faulty/evaluated.
const sources = {
  throws: 'module.exports.Throws = function () { throw new Error("Throws failed on purpose"); };\n',
  evil: `globalThis.faultyEvaluated = true;
module.exports.Evil = function (props, host) {
  host.call("evaluated", { action: "acme/faulty/evaluated", input: {} });
  host.render("evil code ran");
  return { update() {}, result() {}, dispatch() {}, resize() {}, dispose() {} };
};
`,
};
type Name = keyof typeof sources;

const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

const FaultyApi = Plugin.api("acme/faulty", {
  actions: {
    view: Action.query({
      description:
        "Streams the view Faulty: a Device whose component throws, a Device whose code does not match its SHA-256, and the text sibling.",
      stream: true,
      output: ViewOp,
    }),
    device: Action.query({
      description: "Answers the device code of the given name.",
      input: Schema.Struct({ name: Schema.Literals(["throws", "evil"]) }),
      output: Schema.String,
    }),
    evaluated: Action.command({
      description:
        "Counts each call, which only the evil device code makes, and answers the count.",
      output: Schema.Int,
    }),
    count: Action.query({
      description: "Answers how many times acme/faulty/evaluated was called.",
      output: Schema.Int,
    }),
  },
});

const device = (name: Name, sha: string, exported: string): Node => ({
  t: "Device",
  p: {
    module: { sha256: sha, fetch: { action: FaultyApi.actions.device.name, input: { name } } },
    export: exported,
    props: {},
  },
});

export default Plugin.define(FaultyApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      const evaluated = yield* Ref.make(0);
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.succeed([
            ...views,
            { title: "Faulty", call: { action: FaultyApi.actions.view.name, input: {} } },
          ]),
        { stage: "extend" },
      );
      const rows: ReadonlyArray<Row> = [
        { key: "throws", order: "0", node: device("throws", sha256(sources.throws), "Throws") },
        { key: "evil", order: "1", node: device("evil", sha256("other code"), "Evil") },
        { key: "sibling", order: "2", node: { t: "Text", c: ["sibling"] } },
      ];
      return {
        view: {
          run: () =>
            Effect.succeed(
              Stream.concat(Stream.succeed({ _tag: "Snapshot", rows } as const), Stream.never),
            ),
        },
        device: {
          run: ({ name }) =>
            Object.hasOwn(sources, name)
              ? Effect.succeed(sources[name])
              : Effect.fail(ActionFailed.failed(`no device code is named ${name}`)),
        },
        evaluated: { run: () => Ref.updateAndGet(evaluated, (count) => count + 1) },
        count: { run: () => Ref.get(evaluated) },
      };
    }),
});
