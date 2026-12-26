import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type { Script } from "@usepico/kernel/testing";
import { Actions, Kernel } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { ShellApi } from "@usepico/shell/api";
import { asUi, S1, scriptedModels, tempDir } from "../test/shell.ts";

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const id = (n: number) => `01KDVDNB00000000000000000${n}`;

interface Planted {
  readonly id: number;
  readonly command: string;
  readonly call?: string;
  readonly live?: boolean;
  readonly job?: boolean;
  readonly pid?: number;
  readonly exit?: string;
  readonly out?: string;
  readonly startedAgo?: number;
}

// Writes what pico/shell leaves on disk for a command of S1 before pico starts.
const plant = (dir: string, cwd: string, commands: ReadonlyArray<Planted>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(`${dir}/shell/live`, { recursive: true });
    for (const each of commands) {
      const path = `${dir}/shell/${S1}/${id(each.id)}`;
      yield* fs.makeDirectory(path, { recursive: true });
      const started = (yield* Clock.currentTimeMillis) - (each.startedAgo ?? 0);
      yield* fs.writeFileString(
        `${path}/meta.json`,
        toJson({
          command: each.command,
          cwd,
          timeout: 300,
          session: S1,
          started,
          ...(each.call === undefined ? {} : { call: each.call }),
        }),
      );
      if (each.live === true) yield* fs.writeFileString(`${dir}/shell/live/${id(each.id)}`, S1);
      if (each.job === true) yield* fs.writeFileString(`${path}/job`, "");
      if (each.pid !== undefined) yield* fs.writeFileString(`${path}/pid`, `${each.pid}\n`);
      if (each.exit !== undefined) yield* fs.writeFileString(`${path}/exit`, each.exit);
      if (each.out !== undefined) yield* fs.writeFileString(`${path}/out`, each.out);
    }
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const listing = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const names = yield* fs.readDirectory(`${dir}/shell`, { recursive: true });
    return names.toSorted();
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const resume = (cwd: string, command: string, call: string) =>
  Effect.map(
    Kernel.call(ShellApi.actions.resume.name, { command, cwd, session: S1, call }),
    (outcome) => (outcome._tag === "Success" ? outcome.output : { failed: outcome.message }),
  );

const resumedWith = <A>(commands: ReadonlyArray<Planted>, check: (cwd: string) => Script<A>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const cwd = yield* tempDir;
    yield* plant(dir, cwd, commands);
    const before = yield* listing(dir);
    const models = yield* scriptedModels;
    const result = yield* asUi(dir, models, check(cwd));
    return { dir, cwd, result, before, after: yield* listing(dir) };
  });

describe("pico/shell/resume", () => {
  it.live(
    "answers Done with run's text and the exit file's ending for a command that is no job and has no live entry, and Done with the Lost ending when only its pid is there, and changes nothing on disk",
    () =>
      Effect.gen(function* () {
        const { result, before, after } = yield* resumedWith(
          [
            { id: 1, command: "echo a; exit 3", call: "call_1", exit: "exited 3\n", out: "a\n" },
            { id: 2, command: "sleep 9", call: "call_2", pid: 999_999, out: "begun\n" },
          ],
          (cwd) =>
            Effect.all([resume(cwd, "echo a; exit 3", "call_1"), resume(cwd, "sleep 9", "call_2")]),
        );
        expect(result).toStrictEqual([
          {
            _tag: "Done",
            exit: { _tag: "Exited", code: 3 },
            output: "a\n",
            cut: false,
            text: "a\n[exit code 3]",
          },
          {
            _tag: "Done",
            exit: { _tag: "Lost" },
            output: "begun\n",
            cut: false,
            text: "begun\n[ended without recording how: its processes were killed from outside]",
          },
        ]);
        expect(after).toStrictEqual(before);
      }).pipe(Effect.scoped),
  );

  it.live(
    "answers Running with a text that does not say how long it ran for a command whose job file exists, also when its exit file does",
    () =>
      Effect.gen(function* () {
        const { result, dir } = yield* resumedWith(
          [
            { id: 1, command: "sleep 99", call: "call_1", job: true, pid: 999_999, out: "x\n" },
            {
              id: 2,
              command: "echo b",
              call: "call_2",
              job: true,
              pid: 999_999,
              exit: "exited 0\n",
              out: "b\n",
            },
          ],
          (cwd) => Effect.all([resume(cwd, "sleep 99", "call_1"), resume(cwd, "echo b", "call_2")]),
        );
        const log = (n: number) => `${dir}/shell/${S1}/${id(n)}/out`;
        const text = (n: number) =>
          `[now job ${id(n)}, whose report arrives as a notice when the command ends; its output goes to ${log(n)}]`;
        expect(result).toStrictEqual([
          { _tag: "Running", job: id(1), output: "x\n", log: log(1), text: text(1) },
          { _tag: "Running", job: id(2), output: "b\n", log: log(2), text: text(2) },
        ]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "fails with 'the command did not start' for a record without a pid, live entry or exit file, and for a call without a record, also when the session has records of other commands and of the same call id",
    () =>
      Effect.gen(function* () {
        const { result } = yield* resumedWith(
          [
            { id: 1, command: "echo never", call: "call_1" },
            { id: 2, command: "echo other", call: "call_2", exit: "exited 0\n" },
            { id: 3, command: "echo untagged", exit: "exited 0\n" },
          ],
          (cwd) =>
            Effect.all([
              resume(cwd, "echo never", "call_1"),
              resume(cwd, "echo missing", "call_9"),
              resume(cwd, "echo other", "call_1"),
              resume(cwd, "echo never", "call_2"),
            ]),
        );
        expect(result).toStrictEqual(Array(4).fill({ failed: "the command did not start" }));
      }).pipe(Effect.scoped),
  );

  it.live(
    "answers about the command the call ran when the session reuses its id for other commands, and takes the newest record of that command",
    () =>
      Effect.gen(function* () {
        const { result } = yield* resumedWith(
          [
            { id: 1, command: "echo a", call: "call_1", exit: "exited 1\n", out: "old\n" },
            { id: 2, command: "echo b", call: "call_1", exit: "exited 2\n", out: "b\n" },
            { id: 3, command: "echo a", call: "call_1", exit: "exited 3\n", out: "new\n" },
            { id: 4, command: "echo c", call: "call_2", exit: "exited 4\n", out: "c\n" },
          ],
          (cwd) => Effect.all([resume(cwd, "echo a", "call_1"), resume(cwd, "echo b", "call_1")]),
        );
        expect(
          result.map((each) =>
            typeof each === "object" && each !== null && "text" in each ? each.text : each,
          ),
        ).toStrictEqual(["new\n[exit code 3]", "b\n[exit code 2]"]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "fails saying that no record tells whether the command started when the call has no record but the session has one of the same command that carries no call id",
    () =>
      Effect.gen(function* () {
        const { result } = yield* resumedWith(
          [
            { id: 1, command: "echo a", pid: 999_999 },
            { id: 2, command: "echo b", call: "call_2", exit: "exited 0\n" },
          ],
          (cwd) =>
            Effect.all([
              resume(cwd, "echo a", "call_1"),
              resume(cwd, "echo b", "call_1"),
              resume(cwd, "echo c", "call_1"),
            ]),
        );
        expect(result).toStrictEqual([
          {
            failed:
              "no record tells whether this command started: an earlier record of it carries no call id. Check before running it again.",
          },
          { failed: "the command did not start" },
          { failed: "the command did not start" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "waits for the recovery of a command with a live entry: it answers Running once pico/shell made it a job, and 'did not start' once it let a command go that never showed a wrapper",
    () =>
      Effect.gen(function* () {
        const { result, dir } = yield* resumedWith(
          [
            { id: 1, command: "sleep 99", call: "call_1", live: true, pid: 999_999 },
            { id: 2, command: "echo late", call: "call_2", live: true, startedAgo: 8_000 },
          ],
          (cwd) =>
            Effect.gen(function* () {
              const answers = yield* Effect.all([
                resume(cwd, "sleep 99", "call_1"),
                resume(cwd, "echo late", "call_2"),
              ]);
              const jobs = yield* Actions.call(JobsApi.actions.list, { session: S1 });
              return { answers, listed: jobs.jobs.map((job) => job.id) };
            }),
        );
        const log = `${dir}/shell/${S1}/${id(1)}/out`;
        expect(result.answers).toStrictEqual([
          {
            _tag: "Running",
            job: id(1),
            output: "",
            log,
            text: `[now job ${id(1)}, whose report arrives as a notice when the command ends; its output goes to ${log}]`,
          },
          { failed: "the command did not start" },
        ]);
        expect(result.listed).toStrictEqual([id(1)]);
      }).pipe(Effect.scoped),
    30_000,
  );
});
