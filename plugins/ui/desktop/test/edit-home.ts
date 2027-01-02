// A home whose session s1 can be driven with scripted runs, and a window opened on it.
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "./electron.ts";
import { openFromTree, panels, promise, settled } from "./layout-window.ts";
import { picoHomeWith, scriptOn, startDaemon } from "./pico.ts";
import { stepsRowWith, toolResultSeq } from "./steps-row.ts";

export const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };

export const homeWithEdits = (toml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(toml);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/harbor`;
    yield* makeDirectory(project);
    const { id } = (yield* script("pico/workspaces/create", {
      name: "harbor",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: s1, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s1 });
    let runs = 0;
    const run = (text: string) =>
      Effect.gen(function* () {
        runs += 1;
        yield* script("pico/loop/send", {
          session: s1,
          id: `01KDVDNAZ9GMVY4WD7SY5WV${String(runs).padStart(3, "0")}`,
          text,
        });
        yield* settled(
          Effect.map(
            script("pico/transcript/read", { session: s1, limit: 1000 }),
            (read) => JSON.stringify(read).split('"kind":"run-end"').length - 1,
          ),
          (ended) => ended === runs,
          "30 seconds",
        );
      });
    const tagOf = (file: string) =>
      Effect.map(
        script("pico/files-tools/read", { path: `${project}/${file}`, session: s1, cwd: project }),
        (read) => (read as { readonly tag: string }).tag,
      );
    const write = (file: string, text: string) =>
      Effect.promise(() => Bun.write(`${project}/${file}`, text));
    const callAt = (nth: number) => toolResultSeq(script, s1, nth);
    return { home, daemon, script, project, run, callAt, tagOf, write };
  });

export const launch = (home: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    return window;
  });

// Opens the steps row that holds the tool result at this seq, and its edit call.
export const openCall = (window: Window, seq: number) =>
  Effect.gen(function* () {
    const work = stepsRowWith(window, seq);
    yield* promise(() => work.getByRole("button", { name: /^Worked for/u }).click());
    yield* promise(() => work.getByRole("button", { name: "edit" }).click());
    return work;
  });
