// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { ModelRef } from "@usepico/models/api";
import * as TestClock from "effect/testing/TestClock";
import { settled } from "@usepico/composer-ui/testing";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import { UiPlugin } from "@usepico/ui/client";
import { daemonDouble, entry, idle, model, rowsOf, said, show } from "../test/conversation.ts";

const listed = (provider: string, id: string, name: string) => ({
  provider,
  model: id,
  name,
  contextWindow: null,
  efforts: [],
});

const switched = (to: ModelRef) => entry(s1, "model", { model: to });
const sol = { provider: "fake", model: "sol" };
const user = (text: string) => `pico/conversation-ui/user: User ${text}`;
const line = (text: string) => `pico/conversation-ui/model-switch: ${text}`;

// A UI plugin that drops the switches from the conversation while it is loaded.
const withoutSwitches = UiPlugin.define(UiPlugin.api("acme/no-switches-ui", {}), {
  hooks: [
    ConversationUi.hooks.rows.on("filter", (rows) =>
      rows.filter((row) => row.type !== "pico/conversation-ui/model-switch"),
    ),
  ],
});

describe("a switch of the model", () => {
  it.effect(
    "says the name pico/models lists for the provider's model and the effort's label, or the id and the effort as they are stored when it knows no name or label, for ten switches with one list of the ready models",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.listModels([
          listed("other", "sol", "Another Sol"),
          listed("fake", "sol", "GPT-6.2 Sol"),
        ]);
        yield* daemon.commit([
          entry(s1, "model", { model }, "model"),
          said("before"),
          switched({ ...sol, effort: "high" }),
          switched(sol),
          ...["minimal", "low", "medium", "xhigh", "max", "turbo"].map((effort) =>
            switched({ ...sol, effort }),
          ),
          switched({ provider: "gone", model: "sol", effort: "high" }),
          switched({ provider: "fake", model: "luna" }),
          said("after"),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).includes(line("Switched to GPT-6.2 Sol")));
        yield* idle;
        expect(rowsOf(element)).toStrictEqual([
          user("before"),
          line("Switched to GPT-6.2 Sol · High"),
          line("Switched to GPT-6.2 Sol"),
          line("Switched to GPT-6.2 Sol · Minimal"),
          line("Switched to GPT-6.2 Sol · Low"),
          line("Switched to GPT-6.2 Sol · Medium"),
          line("Switched to GPT-6.2 Sol · Extra high"),
          line("Switched to GPT-6.2 Sol · Max"),
          line("Switched to GPT-6.2 Sol · turbo"),
          line("Switched to sol · High"),
          line("Switched to luna"),
          user("after"),
        ]);
        expect(daemon.lists).toStrictEqual([{ ready: true }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks for no models until the first switch, shows that one as it happens with the model's id, and puts the name in its place once the list answers",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.listModels([listed("fake", "sol", "GPT-6.2 Sol")]);
        yield* daemon.listing.close;
        yield* daemon.commit([entry(s1, "model", { model }, "model"), said("before")]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length === 1);
        yield* idle;
        expect(rowsOf(element)).toStrictEqual([user("before")]);
        expect(daemon.lists).toStrictEqual([]);

        yield* daemon.commit([switched({ ...sol, effort: "high" })]);
        yield* settled(() => rowsOf(element).length === 2);
        expect(rowsOf(element)).toStrictEqual([user("before"), line("Switched to sol · High")]);

        yield* daemon.listing.open;
        const named = [user("before"), line("Switched to GPT-6.2 Sol · High")];
        yield* settled(() => rowsOf(element)[1] === named[1]);
        expect(rowsOf(element)).toStrictEqual(named);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the model's id when the list fails, asks no more while a switch shows, leaves the rest of the conversation as it is, and asks again when a switch shows after none did",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.listModels({ _tag: "Failed", message: "no plugin has pico/models/list" });
        yield* daemon.commit([said("before"), switched(sol), said("after")]);
        const { element, load } = yield* show(daemon, s1);
        yield* settled(() => daemon.lists.length > 0);
        yield* daemon.listModels([listed("fake", "sol", "GPT-6.2 Sol")]);
        yield* daemon.commit([switched({ ...sol, effort: "high" })]);
        yield* TestClock.adjust("1 minute");
        yield* idle;
        expect(rowsOf(element)).toStrictEqual([
          user("before"),
          line("Switched to sol"),
          user("after"),
          line("Switched to sol · High"),
        ]);
        expect(daemon.lists).toHaveLength(1);

        yield* load([withoutSwitches]);
        yield* settled(() => rowsOf(element).length === 2);
        yield* load([]);
        yield* settled(() => rowsOf(element)[1] === line("Switched to GPT-6.2 Sol"));
        expect(rowsOf(element)).toStrictEqual([
          user("before"),
          line("Switched to GPT-6.2 Sol"),
          user("after"),
          line("Switched to GPT-6.2 Sol · High"),
        ]);
        expect(daemon.lists).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the model's id while pico cannot be reached, and its name within a second of pico being back",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.listModels([listed("fake", "sol", "GPT-6.2 Sol")]);
        yield* daemon.commit([switched(sol)]);
        yield* daemon.disconnect;
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length === 1);
        yield* idle;
        expect(rowsOf(element)).toStrictEqual([line("Switched to sol")]);

        yield* daemon.reconnect;
        yield* TestClock.adjust("1 second");
        yield* settled(() => rowsOf(element)[0] === line("Switched to GPT-6.2 Sol"));
        expect(rowsOf(element)).toStrictEqual([line("Switched to GPT-6.2 Sol")]);
        expect(daemon.lists).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reads the list once more for a model it leaves out and not for one it holds, so a model of a provider that became ready since shows its name",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const held = [listed("fake", "sol", "GPT-6.2 Sol"), listed("fake", "mini", "GPT-6.2 Mini")];
        yield* daemon.listModels(held);
        yield* daemon.commit([switched(sol)]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element)[0] === line("Switched to GPT-6.2 Sol"));
        yield* daemon.commit([switched({ provider: "fake", model: "mini" })]);
        yield* idle;
        expect(rowsOf(element)[1]).toBe(line("Switched to GPT-6.2 Mini"));
        expect(daemon.lists).toHaveLength(1);

        yield* daemon.listModels([...held, listed("later", "luna", "GPT-6.2 Luna")]);
        yield* daemon.commit([switched({ provider: "later", model: "luna" })]);
        yield* settled(() => rowsOf(element)[2] === line("Switched to GPT-6.2 Luna"));
        yield* daemon.commit([switched({ provider: "gone", model: "terra" })]);
        yield* TestClock.adjust("1 minute");
        yield* idle;
        expect(rowsOf(element)).toStrictEqual([
          line("Switched to GPT-6.2 Sol"),
          line("Switched to GPT-6.2 Mini"),
          line("Switched to GPT-6.2 Luna"),
          line("Switched to terra"),
        ]);
        expect(daemon.lists).toHaveLength(3);
      }).pipe(Effect.scoped),
  );
});
