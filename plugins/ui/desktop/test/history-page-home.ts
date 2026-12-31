// A home whose sessions have the times, titles, workspaces and archive marks a test sets, and what a person sees
// of the History page in the desktop window.
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import type { Window } from "./electron.ts";
import { homeWithAutomations } from "./keys-home.ts";
import { promise } from "./layout-window.ts";
import { scriptOn, startDaemon } from "./pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };

const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// A ULID whose first ten characters hold the time, so that a session made at that time has that creation time.
export const idAt = (time: number, n: number) => {
  let rest = time;
  let head = "";
  for (let place = 0; place < 10; place++) {
    head = alphabet[rest % 32] + head;
    rest = Math.floor(rest / 32);
  }
  return `${head}${"0".repeat(10)}${String(n).padStart(6, "0")}`;
};

export interface Seed {
  readonly n: number;
  readonly title: string;
  // The name of the workspace, or null for a session in none.
  readonly workspace: string | null;
  readonly archived?: boolean;
  // The time of its messages, or of its creation when it has none.
  readonly at: number;
  readonly messages?: ReadonlyArray<string>;
}

let inputs = 0;

const said = (text: string) => ({
  kind: "input",
  key: `01KDVDNAZ9GMVY4WD7SY${String(++inputs).padStart(6, "0")}`,
  data: { from: "pico/server", text },
});

export const homeWithHistory = (
  seeds: ReadonlyArray<Seed>,
  { archivedWorkspaces = [] }: { readonly archivedWorkspaces?: ReadonlyArray<string> } = {},
) =>
  Effect.gen(function* () {
    const made = yield* homeWithAutomations();
    const { script, home } = made;
    const workspaces = new Map<string, string>([["harbor", made.workspace ?? ""]]);
    const names = [
      ...new Set(seeds.flatMap(({ workspace }) => (workspace === null ? [] : [workspace]))),
    ];
    for (const name of names) {
      if (workspaces.has(name)) continue;
      const created = (yield* script("pico/workspaces/create", {
        name,
        projects: [`${home.dir}/${name}`],
      })) as { readonly id: string };
      workspaces.set(name, created.id);
    }
    const ids = new Map<number, string>();
    for (const seed of seeds) {
      const id = idAt(seed.at, seed.n);
      ids.set(seed.n, id);
      yield* script("pico/loop/create", { id, cwd: home.dir, model });
      const workspace = seed.workspace === null ? undefined : workspaces.get(seed.workspace);
      if (workspace !== undefined)
        yield* script("pico/workspaces/open", { workspace, session: id });
      yield* script("pico/titles/set", { session: id, title: seed.title });
      if ((seed.messages ?? []).length > 0)
        yield* script("pico/transcript/write", {
          session: id,
          entries: (seed.messages ?? []).map(said),
        } as never);
      if (seed.archived === true)
        yield* script("pico/loop/archive", { session: id, archived: true });
    }
    for (const name of archivedWorkspaces)
      yield* script("pico/workspaces/patch", { id: workspaces.get(name) ?? "", archived: true });
    // The entries were written now. The daemon keeps what it computed from them, so it stops while the times
    // the test set replace the real ones, and starts again.
    yield* made.daemon.stop;
    const db = new Database(`${home.home}/data/@usepico/transcript/transcript.db`);
    for (const seed of seeds)
      db.run("UPDATE entries SET created_at = ? WHERE session_id = ? AND kind = 'input'", [
        seed.at,
        ids.get(seed.n) ?? "",
      ]);
    db.close();
    const daemon = yield* startDaemon(home);
    const again = yield* scriptOn(home.home);
    return { ...made, daemon, script: again, ids, workspaces };
  });

export const historyOf = ({ page }: Window) => page.locator("section[data-history]");

// The groups of the list as headings with the rows under each, a row as its text.
export const groupsOf = (window: Window) =>
  promise(() =>
    historyOf(window)
      .locator("section[aria-label]")
      .evaluateAll((groups) =>
        groups.map((group) => ({
          day: group.querySelector("h2")?.textContent ?? "",
          rows: [...group.querySelectorAll("li")].map((row) =>
            row.innerHTML
              .replaceAll(/<[^>]*>/gu, " ")
              .replaceAll(/\s+/gu, " ")
              .trim(),
          ),
        })),
      ),
  );

export const titlesOf = (window: Window) =>
  promise(() =>
    historyOf(window).locator("li[data-session] [data-open] > span:first-child").allInnerTexts(),
  );

type Script = (action: string, input: never) => Effect.Effect<unknown>;

// Whether the newest archive entry of the session archives it, and how many runs it started.
export const archiveOf = (script: Script, session: string) =>
  Effect.gen(function* () {
    const read = (kind: string, order: "asc" | "desc", limit: number) =>
      Effect.map(
        script("pico/transcript/read", {
          session,
          order,
          limit,
          where: { _tag: "In", field: "kind", values: [kind] },
        } as never),
        (answer) =>
          (answer as { entries: ReadonlyArray<{ data: { archived?: boolean } }> }).entries,
      );
    const [latest] = yield* read("archive", "desc", 1);
    const runs = yield* read("run-start", "asc", 100);
    return { archived: latest?.data.archived === true, runs: runs.length };
  });
