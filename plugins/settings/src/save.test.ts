import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { SettingsApi } from "@usepico/settings/api";
import { declare, owner, run, seeded, tempDir, until } from "../test/settings.ts";

const Url = Schema.NullOr(
  Schema.String.check(Schema.isPattern(/^wss:\/\//, { message: "Use wss:// and a host" })),
);
const url = {
  key: "acme/notes/url",
  title: "Address",
  description: "Where.",
  schema: Url,
  default: null,
};
const days = {
  key: "acme/notes/days",
  title: "Days",
  description: "How long.",
  schema: Schema.Int.check(Schema.isGreaterThan(0, { message: "Use 1 or more" })),
  default: 90,
};
const groups = {
  key: "acme/ci/groups",
  title: "Groups",
  description: "Slots.",
  schema: Schema.Record(Schema.String, Schema.Int.check(Schema.isGreaterThan(0))),
  default: {},
};
const tools = {
  key: "acme/ci/tools",
  title: "Tools",
  description: "Tools.",
  schema: Schema.Boolean,
  default: false,
  restart: true,
} as const;

const pair = {
  key: "acme/notes/pair",
  title: "Pair",
  description: "Two numbers.",
  schema: Schema.Struct({ a: Schema.Int, b: Schema.Int }),
  default: { a: 1, b: 2 },
};
const notes = owner("acme/notes", declare(url), declare(days), declare(pair));
const ci = owner("acme/ci", declare(groups), declare(tools));

const list = Actions.call(SettingsApi.actions.list, {});
const get = (key: string) => Actions.call(SettingsApi.actions.get, { key });
const save = (set: Record<string, Schema.Json>, reset: ReadonlyArray<string> = []) =>
  Actions.call(SettingsApi.actions.save, { set, reset });
const row = (key: string) => Effect.map(list, (rows) => rows.find((each) => each.key === key));

describe("list", () => {
  it.effect("gives each setting its owner, texts, JSON Schema, default and value", () =>
    Effect.scoped(
      run(
        [notes, ci],
        Effect.gen(function* () {
          expect(yield* row("acme/notes/days")).toStrictEqual({
            owner: "acme/notes",
            key: "acme/notes/days",
            title: "Days",
            description: "How long.",
            schema: expect.objectContaining({ type: "integer", exclusiveMinimum: 0 }),
            default: 90,
            value: 90,
            needsRestart: false,
            invalid: null,
          });
          expect((yield* list).map((each) => each.key).toSorted()).toStrictEqual([
            "acme/ci/groups",
            "acme/ci/tools",
            "acme/notes/days",
            "acme/notes/pair",
            "acme/notes/url",
          ]);
        }),
      ),
    ),
  );
});

describe("list schemas", () => {
  const Name = Schema.String.annotate({ identifier: "acme/notes/Name" });
  const named = owner(
    "acme/notes",
    declare({
      key: "acme/notes/one",
      title: "One",
      description: "A name or none.",
      schema: Schema.NullOr(Name),
      default: null,
    }),
    declare({
      key: "acme/notes/many",
      title: "Many",
      description: "Names.",
      schema: Schema.Array(Name),
      default: [],
    }),
  );

  it.effect("give a type with an identifier as a $ref to its name, defined in $defs", () =>
    Effect.scoped(
      run(
        [named],
        Effect.gen(function* () {
          const ref = { $ref: "#/$defs/acme~1notes~1Name" };
          const definitions = { $defs: { "acme/notes/Name": { type: "string" } } };
          expect((yield* row("acme/notes/one"))?.schema).toStrictEqual({
            anyOf: [ref, { type: "null" }],
            ...definitions,
          });
          expect((yield* row("acme/notes/many"))?.schema).toStrictEqual({
            type: "array",
            items: ref,
            ...definitions,
          });
        }),
      ),
    ),
  );
});

describe("a schema that throws", () => {
  const throwing = Schema.String.check(
    Schema.makeFilter((text: string) => {
      if (text === "a") throw new Error("boom");
      return true;
    }),
  );
  const needsAsync = Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect((text: string) =>
        Effect.sleep("1 millis").pipe(Effect.as(text)),
      ),
      encode: SchemaGetter.passthrough(),
    }),
  );
  const unwritable = Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.passthrough(),
      encode: SchemaGetter.transform((text: string) => {
        if (text === "w") throw new Error("cannot write");
        return text;
      }),
    }),
  );
  const broken = (key: string, schema: Schema.Codec<string, Schema.Json>) =>
    declare({ key, title: "Broken", description: "Dies.", schema, default: "" });
  const bad = owner(
    "acme/bad",
    broken("acme/bad/throws", throwing),
    broken("acme/bad/async", needsAsync),
    broken("acme/bad/unwritable", unwritable),
  );

  it.effect(
    "lists a value that cannot be written back with the other bad keys, and saves nothing",
    () =>
      Effect.scoped(
        run(
          [bad, notes],
          Effect.gen(function* () {
            const answer = yield* save({ "acme/bad/unwritable": "w", "acme/notes/days": "x" });
            expect(answer).toStrictEqual({
              _tag: "Refused",
              problems: [
                {
                  key: "acme/bad/unwritable",
                  path: [],
                  message: expect.stringContaining("could not be checked"),
                },
                { key: "acme/notes/days", path: [], message: expect.any(String) },
              ],
            });
            expect(yield* get("acme/bad/unwritable")).toBe("");
          }),
        ),
      ),
  );

  it.effect("refuses only its own key on save, saying it could not be checked", () =>
    Effect.scoped(
      run(
        [bad, notes],
        Effect.gen(function* () {
          const answer = yield* save({
            "acme/bad/throws": "a",
            "acme/bad/async": "b",
            "acme/bad/unwritable": "w",
            "acme/notes/days": 7,
          });
          expect(answer).toStrictEqual({
            _tag: "Refused",
            problems: [
              {
                key: "acme/bad/throws",
                path: [],
                message: expect.stringContaining("could not be checked"),
              },
              {
                key: "acme/bad/async",
                path: [],
                message: expect.stringContaining("could not be checked"),
              },
            ],
          });
          expect(yield* get("acme/notes/days")).toBe(90);
          expect(yield* save({ "acme/notes/days": 7 })).toStrictEqual({ _tag: "Saved" });
        }),
      ),
    ),
  );

  it.effect(
    "gives the default on a read, with invalid saying why, and fails no other plugin's list",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const dir = yield* tempDir;
          yield* seeded(dir, {
            "acme/bad/throws": "a",
            "acme/bad/async": "b",
            "acme/bad/unwritable": "w",
            "acme/notes/days": 7,
          });
          yield* run(
            [bad, notes],
            Effect.gen(function* () {
              expect(yield* row("acme/bad/throws")).toMatchObject({
                value: "",
                invalid: expect.stringContaining("could not be checked"),
              });
              expect(yield* row("acme/bad/async")).toMatchObject({
                value: "",
                invalid: expect.stringContaining("could not be checked"),
              });
              expect(yield* row("acme/bad/unwritable")).toMatchObject({
                value: "",
                invalid: expect.stringContaining("could not be checked"),
              });
              expect(yield* row("acme/notes/days")).toMatchObject({ value: 7, invalid: null });
            }),
            dir,
          );
        }),
      ),
  );
});

describe("save", () => {
  it.effect("saves nothing and lists every problem when one of several values is bad", () =>
    Effect.scoped(
      run(
        [notes, ci],
        Effect.gen(function* () {
          const before = yield* list;
          const answer = yield* save({
            "acme/ci/tools": true,
            "acme/notes/url": "http://x",
            "acme/ci/groups": { ci: 0, docs: 2 },
            "acme/ci/tols": 1,
          });
          expect(answer).toStrictEqual({
            _tag: "Refused",
            problems: [
              { key: "acme/notes/url", path: [], message: "Use wss:// and a host" },
              expect.objectContaining({ key: "acme/ci/groups", path: ["ci"] }),
              { key: "acme/ci/tols", path: [], message: "acme/ci/tols is not a known setting" },
            ],
          });
          expect(yield* list).toStrictEqual(before);
        }),
      ),
    ),
  );

  it.effect("lists each bad place of a value, with its path", () =>
    Effect.scoped(
      run(
        [ci, notes],
        Effect.gen(function* () {
          expect(yield* save({ "acme/notes/pair": { a: "x", b: "y" } })).toMatchObject({
            problems: [
              { key: "acme/notes/pair", path: ["a"] },
              { key: "acme/notes/pair", path: ["b"] },
            ],
          });
          const answer = yield* save({ "acme/ci/groups": { a: 0, b: 1, c: -1 } });
          expect(answer).toMatchObject({
            _tag: "Refused",
            problems: [
              { key: "acme/ci/groups", path: ["a"] },
              { key: "acme/ci/groups", path: ["c"] },
            ],
          });
        }),
      ),
    ),
  );

  it.effect("refuses a property the schema does not name, and a key in both set and reset", () =>
    Effect.scoped(
      run(
        [
          owner(
            "acme/notes",
            declare({
              ...url,
              key: "acme/notes/pair",
              schema: Schema.Struct({ a: Schema.Int }),
              default: { a: 1 },
            }),
            declare(days),
          ),
        ],
        Effect.gen(function* () {
          const answer = yield* save({ "acme/notes/pair": { a: 1, b: 2 }, "acme/notes/days": 3 }, [
            "acme/notes/days",
          ]);
          expect(answer).toStrictEqual({
            _tag: "Refused",
            problems: [
              {
                key: "acme/notes/days",
                path: [],
                message: "acme/notes/days is in both set and reset",
              },
              expect.objectContaining({ key: "acme/notes/pair", path: ["b"] }),
            ],
          });
        }),
      ),
    ),
  );

  it.effect("saves every value together and resets a key to its default", () =>
    Effect.scoped(
      run(
        [notes, ci],
        Effect.gen(function* () {
          yield* save({ "acme/notes/days": 7, "acme/notes/url": "wss://relay.example" });
          expect(yield* save({ "acme/ci/groups": { ci: 2 } }, ["acme/notes/days"])).toStrictEqual({
            _tag: "Saved",
          });
          expect([
            yield* get("acme/notes/days"),
            yield* get("acme/notes/url"),
            yield* get("acme/ci/groups"),
          ]).toStrictEqual([90, "wss://relay.example", { ci: 2 }]);
        }),
      ),
    ),
  );

  it.effect("answers a reset of an inherited property name as an unknown key", () =>
    Effect.scoped(
      run(
        [notes],
        Effect.gen(function* () {
          expect(yield* save({}, ["toString"])).toStrictEqual({
            _tag: "Refused",
            problems: [{ key: "toString", path: [], message: "toString is not a known setting" }],
          });
        }),
      ),
    ),
  );

  it.effect("fails get for a key that no plugin that is on declares", () =>
    Effect.scoped(
      run(
        [notes],
        Effect.gen(function* () {
          const failed = yield* Effect.flip(get("acme/ci/groups"));
          expect(failed.message).toBe("acme/ci/groups is not a known setting");
        }),
      ),
    ),
  );
});

describe("needsRestart", () => {
  it.effect("is on while a restart setting differs from the value this start began with", () =>
    Effect.scoped(
      run(
        [ci, notes],
        Effect.gen(function* () {
          const flags = Effect.map(list, (rows) =>
            Object.fromEntries(rows.map((each) => [each.key, each.needsRestart])),
          );
          expect((yield* flags)["acme/ci/tools"]).toBe(false);
          yield* save({ "acme/ci/tools": true, "acme/notes/days": 3 });
          expect(yield* flags).toMatchObject({ "acme/ci/tools": true, "acme/notes/days": false });
          yield* save({ "acme/ci/tools": false });
          expect((yield* flags)["acme/ci/tools"]).toBe(false);
        }),
      ),
    ),
  );
});

describe("stored values", () => {
  it.effect("survive a restart, also when their plugin was off for one start", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* run([notes], save({ "acme/notes/days": 5 }), dir);
        yield* run(
          [ci],
          Effect.gen(function* () {
            expect((yield* list).map((each) => each.key)).not.toContain("acme/notes/days");
          }),
          dir,
        );
        yield* run(
          [notes],
          Effect.gen(function* () {
            expect(yield* get("acme/notes/days")).toBe(5);
          }),
          dir,
        );
      }),
    ),
  );

  it.effect("are read from a database seeded before the start", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* seeded(dir, { "acme/notes/days": 8 });
        yield* run(
          [notes],
          Effect.gen(function* () {
            expect(yield* get("acme/notes/days")).toBe(8);
          }),
          dir,
        );
      }),
    ),
  );

  it.effect("give the default, and list says why, once the schema no longer takes them", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* run([notes], save({ "acme/notes/days": 5 }), dir);
        const stricter = owner(
          "acme/notes",
          declare({
            ...days,
            schema: Schema.Int.check(Schema.isGreaterThan(10, { message: "Use more than 10" })),
          }),
        );
        yield* run(
          [stricter],
          Effect.gen(function* () {
            expect(yield* get("acme/notes/days")).toBe(90);
            expect(yield* row("acme/notes/days")).toMatchObject({
              value: 90,
              invalid: "Use more than 10",
            });
          }),
          dir,
        );
      }),
    ),
  );
});

describe("watch", () => {
  it.effect("emits the named keys, then again for a change of either and not of a third", () =>
    Effect.scoped(
      run(
        [notes, ci],
        Effect.gen(function* () {
          const seen: Array<unknown> = [];
          const stream = yield* Actions.subscribe(SettingsApi.actions.watch, {
            keys: ["acme/notes/days", "acme/notes/url"],
          });
          yield* Effect.forkScoped(
            Stream.runForEach(stream, (values) => Effect.sync(() => void seen.push(values))),
          );
          yield* until(
            Effect.sync(() => seen.length),
            (count) => count === 1,
          );
          yield* save({ "acme/ci/groups": { a: 1 } });
          for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
          expect(seen).toHaveLength(1);
          yield* save({ "acme/notes/days": 4 });
          yield* until(
            Effect.sync(() => seen.length),
            (count) => count === 2,
          );
          yield* save({ "acme/notes/url": "wss://x" });
          yield* until(
            Effect.sync(() => seen.length),
            (count) => count === 3,
          );
          yield* save({ "acme/ci/tools": true });
          for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
          expect(seen).toStrictEqual([
            { "acme/notes/days": 90, "acme/notes/url": null },
            { "acme/notes/days": 4, "acme/notes/url": null },
            { "acme/notes/days": 4, "acme/notes/url": "wss://x" },
          ]);
        }),
      ),
    ),
  );
});
