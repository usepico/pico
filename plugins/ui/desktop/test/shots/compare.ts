import { decode, type Picture } from "./png.ts";

// Repeated launches on the agent VM and runs on GitHub runners gave the same pixels for every picture, so a
// picture is stale when any pixel differs.

interface Difference {
  readonly pixels: number;
  readonly largest: number;
}

const differences = (a: Picture, b: Picture): Difference => {
  let pixels = 0;
  let largest = 0;
  for (let at = 0; at < a.width * a.height; at += 1) {
    let most = 0;
    for (let c = 0; c < 4; c += 1)
      most = Math.max(most, Math.abs((a.pixels[at * 4 + c] ?? 0) - (b.pixels[at * 4 + c] ?? 0)));
    if (most > 0) pixels += 1;
    largest = Math.max(largest, most);
  }
  return { pixels, largest };
};

export type Verdict =
  | { readonly _tag: "Same" }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Resized"; readonly was: string; readonly now: string }
  | {
      readonly _tag: "Changed";
      readonly pixels: number;
      readonly of: number;
      readonly largest: number;
    }
  | { readonly _tag: "Failed"; readonly reason: string };

const sizeOf = ({ width, height }: Picture) => `${width}x${height}`;

export const verdictOf = (committed: Uint8Array | undefined, taken: Uint8Array): Verdict => {
  if (committed === undefined) return { _tag: "Missing" };
  const was = decode(committed);
  const now = decode(taken);
  if (was.width !== now.width || was.height !== now.height)
    return { _tag: "Resized", was: sizeOf(was), now: sizeOf(now) };
  const { pixels, largest } = differences(was, now);
  return pixels > 0
    ? { _tag: "Changed", pixels, of: now.width * now.height, largest }
    : { _tag: "Same" };
};

const describe = (verdict: Verdict): string => {
  switch (verdict._tag) {
    case "Same":
      return "unchanged";
    case "Missing":
      return "not committed yet";
    case "Resized":
      return `now ${verdict.now} pixels, committed ${verdict.was}`;
    case "Changed":
      return `${verdict.pixels} of ${verdict.of} pixels differ, by up to ${verdict.largest} of 255`;
    case "Failed":
      return verdict.reason;
  }
};

export interface Row {
  readonly path: string;
  readonly verdict: Verdict;
}

export const replacing = [
  "Dispatch the readme-shots workflow on your branch, then download its artifact over the repo root and commit the pictures:",
  "",
  "```sh",
  "gh workflow run readme-shots.yml --ref <your branch>",
  "gh run list --workflow readme-shots.yml --branch <your branch> --limit 1    # the run id; list again while it shows an older run",
  "gh run watch <run id>    # waits until the run has finished",
  "gh run download <run id> --name readme-shots",
  "```",
].join("\n");

const stale = ({ verdict }: Row) => verdict._tag !== "Same" && verdict._tag !== "Failed";

// The pictures that do not match the committed ones or are missing, one line each.
export const problemsIn = (rows: ReadonlyArray<Row>): string =>
  rows
    .filter(stale)
    .map(({ path, verdict }) => `- ${path}: ${describe(verdict)}`)
    .join("\n");

// What to tell the person about the rows: the stale pictures with the way to replace them, and apart from them
// the pictures that could not be taken. Empty when every picture is the committed one.
export const reportOf = (rows: ReadonlyArray<Row>): string => {
  const failed = rows
    .filter(({ verdict }) => verdict._tag === "Failed")
    .map(({ path, verdict }) => `- ${path}: ${describe(verdict)}`)
    .join("\n");
  const stales = problemsIn(rows);
  return [
    stales === "" ? "" : `These README pictures do not match the app:\n\n${stales}\n\n${replacing}`,
    failed === "" ? "" : `These pictures could not be taken, and were not compared:\n\n${failed}`,
  ]
    .filter((part) => part !== "")
    .join("\n\n");
};
