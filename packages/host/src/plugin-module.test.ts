import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { definitionOf, imported } from "@usepico/host/plugin-module";

const NotesApi = Plugin.api("acme/notes", {
  actions: {
    list: Action.query({ description: "List the notes.", output: Schema.Array(Schema.String) }),
  },
  hooks: {
    added: Hook.define({
      description: "Runs after an add.",
      value: Schema.String,
      onFailure: "skip",
    }),
  },
});

const notes = Plugin.define(NotesApi, {
  setup: () => Effect.succeed({ list: { run: () => Effect.succeed([]) } }),
});

const withApi = (api: Readonly<Record<string, unknown>>) => ({
  ...notes,
  api: { ...notes.api, ...api },
});

const notAPlugin = (issues: string) => `its default export is not a plugin definition: ${issues}`;

const unprintable: unknown = Object.create(null);

const { list } = NotesApi.actions;
const { added } = NotesApi.hooks;

describe("definitionOf", () => {
  it.effect("is the default export of a module whose default export is a plugin definition", () =>
    Effect.gen(function* () {
      const definition = yield* definitionOf({ default: notes });
      expect({ ...definition, setup: undefined }).toStrictEqual({ ...notes, setup: undefined });
    }),
  );

  it.effect.each([
    {
      what: "an action named for another plugin",
      exported: withApi({
        actions: { list: { ...list, name: "pico/transcript/list", plugin: "pico/transcript" } },
      }),
      reason: notAPlugin(
        'api.actions.list.name: Expected "acme/notes/list", got "pico/transcript/list"; api.actions.list.plugin: Expected "acme/notes", got "pico/transcript"',
      ),
    },
    {
      what: "an action whose name is not its key",
      exported: withApi({ actions: { list: { ...list, name: "acme/notes/all" } } }),
      reason: notAPlugin('api.actions.list.name: Expected "acme/notes/list", got "acme/notes/all"'),
    },
    {
      what: "an action that names another plugin",
      exported: withApi({ actions: { list: { ...list, plugin: "pico/transcript" } } }),
      reason: notAPlugin('api.actions.list.plugin: Expected "acme/notes", got "pico/transcript"'),
    },
    {
      what: "a hook named for another plugin",
      exported: withApi({ hooks: { added: { ...added, name: "pico/loop/added" } } }),
      reason: notAPlugin(
        'api.hooks.added.name: Expected "acme/notes/added", got "pico/loop/added"',
      ),
    },
    {
      what: "a hook that names another plugin",
      exported: withApi({ hooks: { added: { ...added, plugin: "pico/loop" } } }),
      reason: notAPlugin('api.hooks.added.plugin: Expected "acme/notes", got "pico/loop"'),
    },
    {
      what: "a plugin name that is not a plugin name",
      exported: withApi({ name: "Acme Notes", actions: {}, hooks: {} }),
      reason: notAPlugin("api.name: Expected a plugin name, <scope>/<name> in lowercase kebab"),
    },
    {
      what: "a requirement that is not a plugin name",
      exported: { ...notes, requires: [{ name: "pico" }] },
      reason: notAPlugin(
        "requires.0.name: Expected a plugin name, <scope>/<name> in lowercase kebab",
      ),
    },
    {
      what: "an action key not in lowercase kebab",
      exported: withApi({ actions: { "Bad!": { ...list, name: "acme/notes/Bad!" } } }),
      reason: notAPlugin('api.actions.Bad!: Expected a key in lowercase kebab, got "Bad!"'),
    },
    {
      what: "a hook key not in lowercase kebab",
      exported: withApi({ hooks: { Added: { ...added, name: "acme/notes/Added" } } }),
      reason: notAPlugin('api.hooks.Added: Expected a key in lowercase kebab, got "Added"'),
    },
    {
      what: "a hook with an action's key",
      exported: withApi({ hooks: { list: { ...added, name: "acme/notes/list" } } }),
      reason: notAPlugin('api.hooks.list: Expected a key no action has, got "list"'),
    },
    {
      what: "a getter that throws",
      exported: {
        get api() {
          throw new Error("bad api getter");
        },
      },
      reason: "reading its default export failed: bad api getter",
    },
    {
      what: "a proxy that throws",
      exported: new Proxy(notes, {
        has: () => {
          throw new Error("no peeking");
        },
        get: () => {
          throw new Error("no peeking");
        },
      }),
      reason: "reading its default export failed: no peeking",
    },
    {
      what: "an error whose message throws",
      exported: {
        get api() {
          throw Object.defineProperty(new Error(), "message", {
            get: () => {
              throw new Error("no message");
            },
          });
        },
      },
      reason: "reading its default export failed: a value that cannot be printed",
    },
    {
      what: "a getter throwing Object.create(null)",
      exported: {
        get api() {
          throw unprintable;
        },
      },
      reason: "reading its default export failed: {}",
    },
  ])("turns off a plugin whose default export has $what, naming why", ({ exported, reason }) =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(definitionOf({ default: exported }))).toBe(reason);
    }),
  );
});

describe("imported", () => {
  it.effect(
    "turns off a plugin whose module throws a value String cannot print, naming the value",
    () =>
      Effect.gen(function* () {
        expect(
          yield* Effect.flip(
            imported(`${import.meta.dirname}/../test/fixtures/throws-unprintable.ts`),
          ),
        ).toBe("its module failed to load: {}");
      }),
  );
});
