import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import { FilesToolsApi, fileMention } from "@usepico/files-tools/api";
import { commandFailed, type Item, MentionSource } from "@usepico/mentions-ui/api";
import { Daemon } from "@usepico/ui/client";
import { filesSourceType } from "./api.ts";

type Match = {
  readonly path: string;
  readonly inside: string;
  readonly ranges: ReadonlyArray<{ readonly from: number; readonly to: number }>;
};

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

// The parts of the file's name that the query matched. The action gives them as offsets of `inside`.
export const marksOf = (inside: string, ranges: Match["ranges"]) => {
  const name = nameOf(inside);
  const start = inside.length - name.length;
  const marks: Array<[number, number]> = [];
  for (const { from, to } of ranges.toSorted((a, b) => a.from - b.from)) {
    const clipped: [number, number] = [
      Math.max(from, start) - start,
      Math.min(to, inside.length) - start,
    ];
    const last = marks.at(-1);
    if (clipped[1] <= clipped[0]) continue;
    if (last !== undefined && clipped[0] <= last[1]) last[1] = Math.max(last[1], clipped[1]);
    else marks.push(clipped);
  }
  return marks;
};

const itemOf = (folder: string, several: boolean, { path, inside, ranges }: Match): Item => {
  const rel = inside.endsWith("/") ? inside.slice(0, -1) : inside;
  return {
    type: fileMention,
    id: path,
    label: nameOf(rel),
    detail: several ? `${nameOf(folder)}/${rel}` : rel,
    marks: marksOf(rel, ranges),
  };
};

// The first of each folder, then the second of each, and so on, without a path twice.
export const inTurns = (lists: ReadonlyArray<ReadonlyArray<Item>>) => {
  const seen = new Set<string>();
  const out: Array<Item> = [];
  for (let at = 0; lists.some((list) => at < list.length); at++)
    for (const list of lists) {
      const item = list[at];
      if (item !== undefined && !seen.has(item.id)) {
        seen.add(item.id);
        out.push(item);
      }
    }
  return out;
};

export const filesSource = MentionSource(filesSourceType).toLayer({
  search: (query, { workspace }) =>
    Stream.fromEffect(
      Effect.gen(function* () {
        const folders = workspace?.projects ?? [];
        if (folders.length === 0) return [];
        const daemon = yield* Daemon;
        const answers = yield* Effect.forEach(
          folders,
          (folder) => Effect.exit(daemon.call(FilesToolsApi.actions.find, { folder, query })),
          { concurrency: "unbounded" },
        );
        const lists = answers.flatMap((answer, at) =>
          Exit.isSuccess(answer)
            ? [
                answer.value.matches.map((match) =>
                  itemOf(folders[at] as string, folders.length > 1, match),
                ),
              ]
            : [],
        );
        const failed = answers.find(Exit.isFailure);
        if (lists.length === 0 && failed !== undefined) {
          const error = failed.cause.reasons.find((reason) => reason._tag === "Fail");
          return yield* Effect.fail(
            commandFailed(error?._tag === "Fail" ? error.error : { _tag: "Offline", reason: "" }),
          );
        }
        return inTurns(lists);
      }),
    ),
});
