// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import automationUi from "@usepico/automation-ui/ui";
import { picoDouble } from "../test/automation.ts";

const page = (automation: string) => ({
  feature: "pico/automation-ui/automation",
  props: { automation },
});
const execution = (id: string) => ({
  feature: "pico/automation-ui/execution",
  props: { execution: id },
});

const nightly = {
  name: "harbor/nightly-tests",
  description: "Runs the tests.",
  crons: [],
  cronsOn: true,
  payload: { type: "object" },
};
const docs = {
  name: "harbor/docs",
  description: "Builds the docs, for a branch if one is given.",
  crons: [],
  cronsOn: true,
  payload: { type: "object", properties: { branch: { type: "string" } } },
};
const needsTag = { _tag: "InvalidPayload", message: "tag: is missing" } as const;
const release = {
  name: "harbor/release",
  description: "Needs a tag.",
  crons: [],
  cronsOn: true,
  payload: {
    type: "object",
    properties: { tag: { type: "string" } },
    required: ["tag"],
  },
};

const [start] = automationUi.commands;

const runIn = (pico: ReturnType<typeof picoDouble>) =>
  Effect.exit(Effect.provide(start?.run ?? Effect.die("no command"), pico.services));

const failure = (exit: Exit.Exit<unknown, { readonly message: string }>) =>
  Exit.isFailure(exit) ? exit.cause.toString() : "";

describe("the command that starts an automation", () => {
  it("is named under its plugin and bound to Mod+N for the Automations sidebar", () => {
    const bindings = automationUi.hooks
      .filter(({ hook }) => hook === "pico/keys-ui/bindings")
      .flatMap(({ run }) => run([]) as ReadonlyArray<unknown>);
    expect(bindings).toStrictEqual([
      {
        key: "Mod+N",
        command: "pico/automation-ui/start",
        sidebar: "pico/automation-ui/automations",
      },
    ]);
    expect([start?.id, start?.label]).toStrictEqual([
      "pico/automation-ui/start",
      "Start automation",
    ]);
  });

  it.effect(
    "starts the automation of the first of its page or an execution in the Space, and opens its execution where Start opens it, from that tab",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([nightly, release], [page("harbor/nightly-tests")]);
        const exit = yield* runIn(pico);
        expect(pico.state.starts).toHaveLength(1);
        expect(pico.state.starts[0]).toMatchObject({
          automation: "harbor/nightly-tests",
          payload: {},
        });
        const started = pico.state.starts[0]?.["id"];
        if (typeof started !== "string") return expect.fail("nothing started");
        expect(Exit.isSuccess(exit) ? exit.value : exit).toStrictEqual({
          ...execution(started),
          where: "beside",
          from: page("harbor/nightly-tests"),
          focus: true,
        });
      }),
  );

  it.effect(
    "opens the execution in the place of the one that is open, and takes an execution for its automation",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble(
          [nightly, release],
          [execution("01JAAAAAAAAAAAAAAAAAAAAAAA"), page("harbor/release")],
        );
        pico.state.executions["01JAAAAAAAAAAAAAAAAAAAAAAA"] = {
          automation: "harbor/nightly-tests",
        };
        const exit = yield* runIn(pico);
        expect(pico.state.starts.map((each) => each["automation"])).toStrictEqual([
          "harbor/nightly-tests",
        ]);
        expect(Exit.isSuccess(exit) && exit.value).toMatchObject({
          where: "reuse",
          from: execution("01JAAAAAAAAAAAAAAAAAAAAAAA"),
        });
      }),
  );

  it.effect(
    "starts an automation that declares no payload, and one whose payload is all optional, with an empty payload",
    () =>
      Effect.gen(function* () {
        for (const each of [nightly, docs]) {
          const pico = picoDouble([each], [page(each.name)]);
          const exit = yield* runIn(pico);
          expect(pico.state.starts).toHaveLength(1);
          expect(pico.state.starts[0]).toMatchObject({ automation: each.name, payload: {} });
          expect(Exit.isSuccess(exit) && exit.value).toMatchObject({
            feature: "pico/automation-ui/execution",
          });
        }
      }),
  );

  it.effect(
    "opens the page in use itself when pico refuses the empty payload, so that a page opened by Start again is kept",
    () =>
      Effect.gen(function* () {
        const handed = {
          feature: page("harbor/release").feature,
          props: { automation: "harbor/release", start: 1 },
        };
        const pico = picoDouble([release], [handed]);
        pico.state.startAnswer = () => Effect.succeed(needsTag);
        const exit = yield* runIn(pico);
        expect(Exit.isSuccess(exit) && exit.value).toStrictEqual({
          ...handed,
          where: "reuse",
          from: handed,
          focus: true,
        });
      }),
  );

  it.effect(
    "opens the page of the automation of an execution in use when pico refuses the empty payload",
    () =>
      Effect.gen(function* () {
        const id = "01JAAAAAAAAAAAAAAAAAAAAAAA";
        const pico = picoDouble([release], [execution(id)]);
        pico.state.executions[id] = { automation: "harbor/release" };
        pico.state.startAnswer = () => Effect.succeed(needsTag);
        const exit = yield* runIn(pico);
        expect(Exit.isSuccess(exit) && exit.value).toStrictEqual({
          ...page("harbor/release"),
          where: "reuse",
          from: execution(id),
          focus: true,
        });
      }),
  );

  it.effect(
    "asks again with the same id after a start that got no answer, and with a new one after an answer",
    () =>
      Effect.gen(function* () {
        const lost = { _tag: "Offline", reason: "cut", mayHaveRun: true } as const;
        const pico = picoDouble([nightly], [page("harbor/nightly-tests")]);
        pico.state.startAnswer = () => Effect.fail(lost);
        yield* runIn(pico);
        pico.state.startAnswer = () => Effect.succeed({ _tag: "Started" });
        yield* runIn(pico);
        yield* runIn(pico);
        const ids = pico.state.starts.map((each) => each["id"]);
        expect(ids).toHaveLength(3);
        expect(ids[1]).toBe(ids[0]);
        expect(ids[2]).not.toBe(ids[0]);
      }),
  );

  it.effect(
    "keeps the id of a start that got no answer for its own automation while another starts",
    () =>
      Effect.gen(function* () {
        const lost = { _tag: "Offline", reason: "cut", mayHaveRun: true } as const;
        const first = picoDouble([docs], [page("harbor/docs")]);
        first.state.startAnswer = () => Effect.fail(lost);
        yield* runIn(first);
        const other = picoDouble([nightly], [page("harbor/nightly-tests")]);
        yield* runIn(other);
        first.state.startAnswer = () => Effect.succeed({ _tag: "Started" });
        yield* runIn(first);
        const [lostId, retriedId] = first.state.starts.map((each) => each["id"]);
        expect(retriedId).toBe(lostId);
        expect(other.state.starts[0]?.["id"]).not.toBe(lostId);
      }),
  );

  it.effect(
    "keeps the id of a start that is still waiting when an earlier start of the same automation is answered",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([nightly], [page("harbor/nightly-tests")]);
        const answers = yield* Effect.forEach([0, 1, 2, 3], () => Deferred.make<void>());
        let asked = 0;
        const answer = (n: number) =>
          Deferred.succeed(answers[n] ?? Deferred.makeUnsafe<void>(), undefined);
        pico.state.startAnswer = () => {
          const answer = answers[asked++];
          return Effect.as(Deferred.await(answer ?? Deferred.makeUnsafe<void>()), {
            _tag: "Started",
          });
        };
        yield* Effect.forkChild(runIn(pico));
        yield* Effect.forkChild(runIn(pico));
        yield* Effect.yieldNow;
        yield* answer(0);
        yield* Effect.yieldNow;
        yield* Effect.forkChild(runIn(pico));
        yield* Effect.yieldNow;
        yield* answer(1);
        yield* Effect.yieldNow;
        yield* Effect.forkChild(runIn(pico));
        yield* Effect.yieldNow;
        const ids = pico.state.starts.map((each) => each["id"]);
        expect(ids).toHaveLength(4);
        expect(ids[1]).toBe(ids[0]);
        expect(ids[2]).not.toBe(ids[0]);
        expect(ids[3]).toBe(ids[2]);
      }),
  );

  it.effect(
    "starts nothing and says what to open when the Space has no page of an automation or an execution",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([nightly], [{ feature: "pico/workspaces-ui/tree", props: {} }]);
        expect(failure(yield* runIn(pico))).toContain("Open an automation to start it.");
        expect(pico.state.starts).toStrictEqual([]);
      }),
  );

  it.effect(
    "says in the words of the start form that pico is not connected, or that the start failed",
    () =>
      Effect.gen(function* () {
        const offline = picoDouble([nightly], [page("harbor/nightly-tests")]);
        offline.state.connected = false;
        expect(failure(yield* runIn(offline))).toContain("pico is not connected.");
        const refused = picoDouble([nightly], [page("harbor/nightly-tests")]);
        refused.state.startAnswer = () => Effect.succeed({ _tag: "NoAutomation" });
        expect(failure(yield* runIn(refused))).toContain(
          "pico has no automation of this name any more.",
        );
      }),
  );
});
