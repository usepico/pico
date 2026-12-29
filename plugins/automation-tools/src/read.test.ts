import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { AutomationApi } from "@usepico/automation/api";
import {
  create,
  executions,
  idIn,
  jobStates,
  missCrons,
  noticed,
  notices,
  pico,
  settled,
  tempDir,
  use,
} from "../test/pico.ts";

const check = "acme/ci/check";
const elsewhere = "01KDVDNA006WS0A7AS7VS1T001";

const parsed = (text: string) =>
  Effect.orDie(Schema.decodeEffect(Schema.fromJsonString(Schema.Json))(text));

const startElsewhere = (automation: string, payload: Readonly<Record<string, string | number>>) =>
  Effect.gen(function* () {
    yield* Actions.call(AutomationApi.actions.start, { id: elsewhere, automation, payload });
    yield* Actions.call(AutomationApi.actions.wait, { execution: elsewhere, timeout: 60 });
  });

describe("automation_list", () => {
  it.effect("shows each automation's description, payload schema and crons", () =>
    Effect.gen(function* () {
      const { failed, text } = yield* pico(
        yield* tempDir,
        Effect.andThen(create(), use("automation_list")),
      );
      const [first, second] = text.split("\n\n");
      const [head, payload, crons] = first?.split("\n") ?? [];
      expect(failed).toBe(false);
      expect(head).toBe(`${check}: Checks a repo's head and runs its tests.`);
      expect(payload).toMatch(
        /^payload: \{"type":"object","properties":\{"repo":\{"type":"string"\}\}/u,
      );
      expect(crons).toBe("crons: 0 3 * * *");
      expect(second).toMatch(/^acme\/ci\/log: Answers a long log\.\npayload: [^\n]*$/u);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "marks crons that are off, and says they are not known when their function has not answered",
    () =>
      Effect.gen(function* () {
        const { text } = yield* pico(
          yield* tempDir,
          Effect.andThen(create(), use("automation_list")),
        );
        const entry = (name: string) => text.split("\n\n").find((each) => each.startsWith(name));
        expect(entry("acme/ci/merge")).toContain(
          "crons: 30 4 * * * (off, so it does not run by them)",
        );
        expect(entry("acme/ci/ship")).toContain("crons: not known now");
      }).pipe(Effect.scoped),
  );

  it.effect("says so when no automation is registered", () =>
    Effect.gen(function* () {
      const said = yield* pico(yield* tempDir, Effect.andThen(create(), use("automation_list")), {
        off: ["ci"],
      });
      expect(said).toEqual({ failed: false, text: "No automation is registered." });
    }).pipe(Effect.scoped),
  );
});

describe("an execution no session started", () => {
  it.effect(
    "makes no job and no notice, whether a cron or another plugin started it, and a session's model lists it and reads it by its id",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* pico(dir, Effect.andThen(create(), use("automation_list")));
        yield* missCrons(dir);
        yield* pico(
          dir,
          Effect.gen(function* () {
            yield* startElsewhere(check, { repo: "pico" });
            const cron = (yield* executions).find(({ id }) => id.startsWith(`${check}@`));
            yield* Actions.call(AutomationApi.actions.wait, {
              execution: cron?.id ?? "",
              timeout: 60,
            });
            const listed = yield* use("automation_executions", { automation: check });
            const read = yield* use("automation_get", { execution: elsewhere });
            const unknown = yield* use("automation_get", { execution: "nothing" });
            expect(yield* executions).toHaveLength(2);
            expect(listed.text).toContain(elsewhere);
            expect(listed.text).toContain(`${check}@`);
            expect(yield* parsed(read.text)).toMatchObject({
              id: elsewhere,
              status: "succeeded",
              payload: { repo: "pico" },
              result: { repo: "pico", tests: "green" },
              steps: [{ name: "lock" }, { name: "run-tests" }],
            });
            expect(unknown).toEqual({
              failed: true,
              text: expect.stringContaining("no execution has the id nothing"),
            });
            expect(yield* jobStates()).toEqual([]);
            expect(yield* notices()).toEqual([]);
          }),
        );
      }).pipe(Effect.scoped),
  );
});

describe("a long result", () => {
  it.effect(
    "is cut to its first 30000 characters in the notice, which names the tool that reads all of it, and that tool shows it part by part in whole characters",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* pico(
          dir,
          Effect.gen(function* () {
            yield* create();
            // Two characters each and one before them, so that the 30000th is the first half of one.
            const log = `a${"😀".repeat(20_000)}`;
            const { text } = yield* use("automation_start", {
              automation: "acme/ci/log",
              payload: { text: log, times: 1 },
            });
            const id = idIn(text);
            yield* noticed();
            yield* settled(dir);
            const [notice = ""] = yield* notices();
            const shown = log.slice(0, 29_999);
            expect(notice).toBe(
              `"acme/ci/log" done (pico/automation-tools, job ${id})\nresult: ${shown}\n[showing the first 29999 of 40001 characters; automation_get with execution ${id} reads all of it from its start]`,
            );
            let whole = "";
            let offset: number | undefined = 0;
            let parts = 0;
            while (offset !== undefined) {
              const part: string = (yield* use("automation_get", { execution: id, offset })).text;
              const [body = "", tail = ""] = part.split("\n\n[showing characters ");
              const next: string | undefined = /continue with offset=(\d+)\]$/u.exec(tail)?.[1];
              expect(tail.startsWith(`${offset + 1}-${offset + body.length} of `)).toBe(true);
              whole += body;
              parts += 1;
              offset = next === undefined ? undefined : Number(next);
            }
            const inside = whole.indexOf("😀") + 1;
            const page = yield* use("automation_get", { execution: id, offset: inside });
            expect(page.text.startsWith("😀😀")).toBe(true);
            expect(page.text).toContain(`[showing characters ${inside}-`);
            const past = yield* use("automation_get", { execution: id, offset: whole.length });
            expect(yield* parsed(whole)).toMatchObject({ id, result: log });
            expect(parts).toBe(3);
            expect(past.failed).toBe(true);
            expect(past.text).toContain(`${whole.length} characters`);
          }),
        );
      }).pipe(Effect.scoped),
  );
});
