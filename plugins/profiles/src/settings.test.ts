import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Kernel from "@usepico/kernel";
import { called, said, toolNamesIn } from "@usepico/pi/testing";
import { profiles } from "@usepico/profiles";
import {
  assign,
  decodedAsHost,
  notesPlugin,
  S1,
  S2,
  S3,
  shellPlugin,
  type Table,
  tempDir,
  turn,
  warningsInto,
  withKernel,
} from "../test/profiles.ts";

const pattern =
  "Expected an action name such as pico/files/read, or a plugin name and /* such as pico/shell/*";
const date = DateTime.toDateUtc(DateTime.makeUnsafe(0));
const inPicoToml = 'pico.toml: [plugins."@usepico/profiles"] ';

const every = ["notes_read", "notes_write", "shell_run", "tool_search", "tool_run"];

const valid = {
  profiles: { reader: { allow: ["acme/notes/read"] }, safe: { deny: ["acme/shell/*"] } },
};

// Assigns S1 reader and S2 safe while both are valid, starts pico again with table, and lets the model
// of S1, S2 and S3, which has no profile, call shell_run once each. fixed is what the model of S1 and
// S2 sees once pico starts with the valid table again.
const broken = (table: Table) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    yield* withKernel(dir, [], valid, [], Effect.andThen(assign(S1, "reader"), assign(S2, "safe")));
    const shell = shellPlugin();
    const calling = [[called("call_1", "shell_run", {})], [said("不行")]];
    const warnings: Array<string> = [];
    const { result, bodies, requests } = yield* withKernel(
      dir,
      [...calling, ...calling, ...calling],
      table,
      [notesPlugin, shell.definition],
      Effect.gen(function* () {
        yield* turn(S1, 1);
        yield* turn(S2, 1);
        const ran = shell.ran();
        yield* turn(S3, 1);
        return { ran, after: shell.ran() };
      }),
    ).pipe(Effect.provide(warningsInto(warnings)));
    const back = yield* withKernel(
      dir,
      [[said("好")], [said("好")]],
      valid,
      [notesPlugin, shellPlugin().definition],
      Effect.andThen(turn(S1, 2), turn(S2, 2)),
    );
    return {
      reader: toolNamesIn(bodies[0]),
      safe: toolNamesIn(bodies[2]),
      plain: toolNamesIn(bodies[4]),
      notice: requests[0]?.system.map(({ text }) => text),
      safeNotice: requests[2]?.system.map(({ text }) => text),
      ran: result,
      warnings: warnings.filter((line) => line.startsWith("pico.toml")),
      fixed: back.bodies.map(toolNamesIn),
    };
  });

const readerGone = {
  reader: [],
  plain: every,
  ran: { ran: 0, after: 1 },
  fixed: [["notes_read"], ["notes_read", "notes_write"]],
};

describe("pico.toml settings of pico/profiles", () => {
  it("decode as the host decodes them, whatever the table holds", () => {
    const tables = [
      {},
      valid,
      { profiles: 3 },
      { profile: valid.profiles },
      { profiles: { reader: { denny: ["acme/shell/*"] }, "team/worker": 3 } },
    ];
    expect(tables.map((table) => Result.isSuccess(decodedAsHost(table)))).toStrictEqual(
      tables.map(() => true),
    );
  });

  it.effect.each([
    [
      "a pattern that is no pattern",
      { deny: ["acme/notes"] },
      `profiles.reader.deny.0: ${pattern}`,
    ],
    [
      "an unknown key",
      { denny: ["acme/notes/*"] },
      "profiles.reader.denny: Expected no excess property",
    ],
    [
      "an off that names pico/profiles",
      { off: ["pico/profiles"] },
      "profiles.reader.off.0: Expected a plugin name other than pico/profiles, which enforces allow and deny",
    ],
    ["a number for its table", 3, "profiles.reader: Expected object"],
    ["a date for its table", date, "profiles.reader: Expected object"],
  ] as const)(
    "with %s in one profile leave its session no tools, a notice with the reason and one warning, and the session of another profile, one without a profile and a later corrected table as they should be",
    ([, reader, reason]) =>
      Effect.gen(function* () {
        expect(yield* broken({ profiles: { ...valid.profiles, reader } })).toStrictEqual({
          ...readerGone,
          safe: ["notes_read", "notes_write"],
          notice: [
            `This session has no tools, because its profile reader is invalid in pico.toml: ${reason}. Tell the user; a fix takes effect when pico restarts.`,
          ],
          safeNotice: [],
          warnings: [
            `${inPicoToml}${reason}; ignoring the profile reader, so a session assigned reader has no tools`,
          ],
        });
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["a number for profiles", { profiles: 3 }, "profiles: Expected object"],
    ["a date for profiles", { profiles: date }, "profiles: Expected object"],
    ["a misspelled profiles", { profile: valid.profiles }, "profile: Expected no excess property"],
  ] as const)(
    "with %s leave every session with a profile no tools and log one warning that names the key",
    ([, table, reason]) =>
      Effect.gen(function* () {
        const notice = (profile: string) => [
          `This session's profile ${profile} is not defined now, so it has no tools. Tell the user.`,
        ];
        expect(yield* broken(table)).toStrictEqual({
          ...readerGone,
          safe: [],
          notice: notice("reader"),
          safeNotice: notice("safe"),
          warnings: [
            `${inPicoToml}${reason}; ignoring it, so a session assigned a profile it was to define has no tools`,
          ],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "define each valid profile beside an unknown key and profiles with a bad name, pattern or plugin name, and warn once of each of those with every reason",
    () =>
      Effect.gen(function* () {
        const name = "Expected a profile name that is not empty and has no /";
        const bad = ["pico/*/read", "pico/files*", "pico/*", "pico/files", "*", "pico/Files/read"];
        const warnings: Array<string> = [];
        const { result } = yield* withKernel(
          yield* tempDir,
          [],
          {
            profile: {},
            profiles: {
              worker: {
                allow: ["pico/files/*"],
                deny: ["pico/files/write"],
                off: ["pico/fold", "acme/missing"],
              },
              "team/worker": {},
              "": {},
              patterns: { allow: bad },
              plugins: { off: ["@usepico/fold"] },
              twice: { deny: ["pico/files"], only: [] },
              empty: {},
            },
          },
          [],
          assign(S1, "patterns"),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(result).toStrictEqual({
          _tag: "ProfileNotFound",
          profile: "patterns",
          known: ["empty", "worker"],
        });
        const warned = (reason: string, profile: string) =>
          `${inPicoToml}${reason}; ignoring the profile ${profile}, so a session assigned ${profile} has no tools`;
        expect(warnings.filter((line) => line.startsWith("pico.toml")).toSorted()).toStrictEqual(
          [
            `${inPicoToml}profile: Expected no excess property; ignoring it, so a session assigned a profile it was to define has no tools`,
            warned(`profiles.team/worker: ${name}`, "team/worker"),
            warned(`profiles.: ${name}`, ""),
            warned(
              bad.map((_, at) => `profiles.patterns.allow.${at}: ${pattern}`).join("; "),
              "patterns",
            ),
            warned(
              "profiles.plugins.off.0: Expected a plugin name, <scope>/<name> in lowercase kebab",
              "plugins",
            ),
            warned(
              `profiles.twice.only: Expected no excess property; profiles.twice.deny.0: ${pattern}`,
              "twice",
            ),
          ].toSorted(),
        );
      }).pipe(Effect.scoped),
  );
});

describe("pico/profiles", () => {
  it.effect("is off while pico/loop and pico/tools are off", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const paths = { data: dir, user: dir, homedir: dir };
      const booted = yield* Layer.build(
        Kernel.layer({ plugins: [{ definition: profiles, settings: {}, paths }] }),
      );
      expect(Context.get(booted, Kernel.PluginStatuses).map(({ status }) => status)).toStrictEqual([
        { _tag: "Off", reason: { _tag: "Requires", plugins: ["pico/loop", "pico/tools"] } },
      ]);
    }).pipe(Effect.scoped),
  );
});
