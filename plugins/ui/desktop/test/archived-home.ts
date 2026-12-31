// A home with the workspace harbor, a session that is not archived and one that is, in harbor, one in an
// archived workspace, one in no workspace and an archived child, all with "cache" in their titles.
import * as Effect from "effect/Effect";
import { homeWithSessions } from "./palette-home.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };

export const warm = ["01KDVDNA006WS0A7AS7VS1T4C1", "Warm the cache at start"] as const;
export const review = ["01KDVDNA006WS0A7AS7VS1T4C2", "Review the cache change"] as const;
export const attic = ["01KDVDNA006WS0A7AS7VS1T4C3", "Clear the cache of the attic"] as const;
export const orphan = ["01KDVDNA006WS0A7AS7VS1T4C4", "Cache notes without a workspace"] as const;
export const child = ["01KDVDNA006WS0A7AS7VS1T4C5", "Cache child of a review"] as const;
export const second = ["01KDVDNA006WS0A7AS7VS1T4C6", "Review the cache sizes"] as const;

export const homeWithArchived = Effect.gen(function* () {
  const made = yield* homeWithSessions();
  const { script } = made;
  const make = (
    [id, title]: readonly [string, string],
    workspace: string | null,
    parent?: string,
  ) =>
    Effect.gen(function* () {
      if (parent === undefined) {
        yield* script("pico/loop/create", { id, cwd: made.home.dir, model });
      } else {
        yield* script("pico/sessions/spawn", {
          prompt: "the cache for the child",
          cwd: made.home.dir,
          session: parent,
          id,
        });
      }
      if (workspace !== null) yield* script("pico/workspaces/open", { workspace, session: id });
      yield* script("pico/titles/set", { session: id, title });
    });
  yield* make(warm, made.workspace ?? "");
  yield* make(review, made.workspace ?? "");
  yield* make(second, made.workspace ?? "");
  yield* make(orphan, null);
  const closed = (yield* script("pico/workspaces/create", {
    name: "attic",
    projects: [`${made.home.dir}/attic`],
  })) as { readonly id: string };
  yield* make(attic, closed.id);
  yield* make(child, null, review[0]);
  yield* script("pico/workspaces/patch", { id: closed.id, archived: true });
  for (const [id] of [review, second, attic, orphan, child])
    yield* script("pico/loop/archive", { session: id, archived: true });
  yield* script("pico/transcript/write", {
    session: review[0],
    entries: [
      {
        kind: "input",
        key: "01KDVDNAZ9GMVY4WD7SY000001",
        data: { from: "pico/server", text: "Does the new cache drop entries too early?" },
      },
    ],
  } as never);
  return made;
});
