import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Actions, Decision, Plugin, type Rule } from "@pico/plugin-api";
import { sessionId } from "../test/fixtures.ts";
import { handlers, settled } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";

const Cases = Plugin.api("test/cases", {
  actions: {
    check: Action.command({
      description: "Return allowed unless an action.call handler blocks it.",
      input: Schema.Struct({ case: Schema.Int, value: Schema.optionalKey(Schema.Json) }),
      output: Schema.String,
    }),
    nested: Action.command({
      description: "Call cases_check from inside this call.",
      input: Schema.Struct({ case: Schema.Int }),
      output: Schema.String,
    }),
  },
});

const cases = Plugin.define(Cases, {
  setup: () =>
    Effect.succeed({
      check: { run: () => Effect.succeed("allowed") },
      nested: { run: (input) => Actions.call(Cases.actions.check, input) },
    }),
});

const eq = (target: string, is: string | number | boolean | null): Rule => ({
  _tag: "Eq",
  target,
  is,
});
const value = (pointer: string) => `/input/value${pointer}`;

const matching: ReadonlyArray<{
  readonly title: string;
  readonly rule: Rule;
  readonly value?: Schema.Json;
  readonly matches: boolean;
}> = [
  { title: "Eq on a missing target", rule: eq(value("/name"), null), value: {}, matches: false },
  {
    title: "Not of Eq on a missing target",
    rule: { _tag: "Not", rule: eq(value("/name"), null) },
    value: {},
    matches: true,
  },
  {
    title: "Eq null on null",
    rule: eq(value("/name"), null),
    value: { name: null },
    matches: true,
  },
  { title: "Eq on a different type", rule: eq(value("/n"), "1"), value: { n: 1 }, matches: false },
  {
    title: "Regex on a missing target",
    rule: { _tag: "Regex", target: value("/command"), regex: "" },
    value: {},
    matches: false,
  },
  {
    title: "Regex on a number",
    rule: { _tag: "Regex", target: value("/n"), regex: "1" },
    value: { n: 1 },
    matches: false,
  },
  {
    title: "Regex on a string",
    rule: { _tag: "Regex", target: value("/command"), regex: "\\bgit\\s+push\\b" },
    value: { command: "cd repo && git  push origin" },
    matches: true,
  },
  {
    title: "Regex with flags",
    rule: { _tag: "Regex", target: value("/command"), regex: "^GIT", flags: "i" },
    value: { command: "git status" },
    matches: true,
  },
  {
    title: "Exists on a missing target",
    rule: { _tag: "Exists", target: value("/name") },
    value: {},
    matches: false,
  },
  {
    title: "Exists on null",
    rule: { _tag: "Exists", target: value("/name") },
    value: { name: null },
    matches: true,
  },
  {
    title: "Some on a value that is not an array",
    rule: { _tag: "Some", target: value("/files"), rule: eq("", "a.ts") },
    value: { files: "a.ts" },
    matches: false,
  },
  {
    title: "Some on an empty array",
    rule: { _tag: "Some", target: value("/files"), rule: { _tag: "Exists", target: "" } },
    value: { files: [] },
    matches: false,
  },
  {
    title: "Some with a pointer relative to each element",
    rule: { _tag: "Some", target: value("/files"), rule: eq("/path", "b.ts") },
    value: { files: [{ path: "a.ts" }, { path: "b.ts" }] },
    matches: true,
  },
  {
    title: "Every on an empty array",
    rule: { _tag: "Every", target: value("/files"), rule: eq("/path", "b.ts") },
    value: { files: [] },
    matches: true,
  },
  {
    title: "Every on a value that is not an array",
    rule: { _tag: "Every", target: value("/files"), rule: { _tag: "Exists", target: "" } },
    value: { files: {} },
    matches: false,
  },
  {
    title: "Every with one element that fails",
    rule: { _tag: "Every", target: value("/files"), rule: { _tag: "Exists", target: "/path" } },
    value: { files: [{ path: "a.ts" }, {}] },
    matches: false,
  },
  {
    title: "Every with every element matching",
    rule: { _tag: "Every", target: value("/files"), rule: { _tag: "Exists", target: "/path" } },
    value: { files: [{ path: "a.ts" }, { path: "b.ts" }] },
    matches: true,
  },
  {
    title: "an escaped pointer",
    rule: eq(value("/a~1b~0c"), 1),
    value: { "a/b~c": 1 },
    matches: true,
  },
  { title: "an array index", rule: eq(value("/1"), "x"), value: ["w", "x"], matches: true },
  {
    title: "the length of an array",
    rule: { _tag: "Exists", target: value("/length") },
    value: ["w", "x"],
    matches: false,
  },
  {
    title: "an index past the end",
    rule: { _tag: "Exists", target: value("/2") },
    value: ["w", "x"],
    matches: false,
  },
  {
    title: "And and Or",
    rule: {
      _tag: "And",
      rules: [{ _tag: "Or", rules: [eq(value("/a"), 2), eq(value("/b"), 1)] }, eq(value("/a"), 1)],
    },
    value: { a: 1, b: 1 },
    matches: true,
  },
  {
    title: "the facts of a top-level call",
    rule: {
      _tag: "And",
      rules: [
        eq("/action", "cases_check"),
        eq("/plugin", "test/cases"),
        eq("/kind", "command"),
        eq("/by/_tag", "Plugin"),
        eq("/by/id", "test/probe"),
        eq("/root/id", "test/probe"),
        { _tag: "Not", rule: { _tag: "Exists", target: "/parent" } },
        { _tag: "Not", rule: { _tag: "Exists", target: "/session" } },
      ],
    },
    matches: true,
  },
];

describe("an action.call rule", () => {
  it.effect("is tested against the call's facts as weir tests a rule", () =>
    Effect.gen(function* () {
      const results = yield* Effect.forEach(matching, (each, index) =>
        Actions.call(Cases.actions.check, {
          case: index,
          ...(each.value === undefined ? {} : { value: each.value }),
        }).pipe(
          Effect.catchTag("ActionFailed", (error) =>
            Effect.succeed(`${error.reason._tag}: ${error.reason.message}`),
          ),
        ),
      );
      expect(results).toStrictEqual(
        matching.map((each) => (each.matches ? `Denied: ${each.title}` : "allowed")),
      );
    }).pipe(
      Effect.provide(
        probe({
          plugins: [
            cases,
            handlers(
              Plugin.api("test/rules", {}),
              matching.map(({ title, rule }, index) => ({
                rule: { _tag: "And", rules: [eq("/input/case", index), rule] },
                handler: () => Effect.succeed(Decision.block(title)),
              })),
            ),
          ],
          requires: [Cases],
        }),
      ),
    ),
  );

  it.effect("sees the session and the parent of a call that has them", () =>
    Effect.gen(function* () {
      const s1 = sessionId("S1");
      const check = (session: boolean) =>
        Actions.call(Cases.actions.check, { case: 0 }, session ? { session: s1 } : {}).pipe(
          Effect.catchTag("ActionFailed", (error) =>
            Effect.succeed(`${error.reason._tag}: ${error.reason.message}`),
          ),
        );
      expect([yield* check(false), yield* check(true)]).toStrictEqual([
        "allowed",
        "Denied: session",
      ]);
      expect(yield* settled(Actions.call(Cases.actions.nested, { case: 1 }))).toBe(
        "Failed: parent",
      );
    }).pipe(
      Effect.provide(
        probe({
          plugins: [
            cases,
            handlers(Plugin.api("test/rules", {}), [
              {
                rule: {
                  _tag: "And",
                  rules: [eq("/input/case", 0), eq("/session", sessionId("S1"))],
                },
                handler: () => Effect.succeed(Decision.block("session")),
              },
              {
                rule: {
                  _tag: "And",
                  rules: [
                    eq("/input/case", 1),
                    eq("/parent", "p3"),
                    eq("/by/id", "test/cases"),
                    eq("/root/id", "test/probe"),
                  ],
                },
                handler: () => Effect.succeed(Decision.block("parent")),
              },
            ]),
          ],
          requires: [Cases],
        }),
      ),
    ),
  );
});
