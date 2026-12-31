import { decode, type Picture } from "./png.ts";

// A taken picture counts as the committed one when at most `pixels` of its pixels differ from it by more
// than `channel` in any of red, green, blue or alpha.
export const tolerance = { channel: 0, pixels: 0 };

export const maxBytes = 150_000;

export interface Difference {
  readonly pixels: number;
  readonly largest: number;
}

export const differences = (a: Picture, b: Picture): Difference => {
  let pixels = 0;
  let largest = 0;
  for (let at = 0; at < a.width * a.height; at += 1) {
    let most = 0;
    for (let c = 0; c < 4; c += 1)
      most = Math.max(most, Math.abs((a.pixels[at * 4 + c] ?? 0) - (b.pixels[at * 4 + c] ?? 0)));
    if (most > 0) pixels += 1;
    if (most > tolerance.channel) largest = Math.max(largest, most);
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
  | { readonly _tag: "Large"; readonly bytes: number };

const sizeOf = ({ width, height }: Picture) => `${width}x${height}`;

export const verdictOf = (committed: Uint8Array | undefined, taken: Uint8Array): Verdict => {
  if (taken.length > maxBytes) return { _tag: "Large", bytes: taken.length };
  if (committed === undefined) return { _tag: "Missing" };
  const was = decode(committed);
  const now = decode(taken);
  if (was.width !== now.width || was.height !== now.height)
    return { _tag: "Resized", was: sizeOf(was), now: sizeOf(now) };
  const { pixels, largest } = differences(was, now);
  return largest > tolerance.channel || pixels > tolerance.pixels
    ? { _tag: "Changed", pixels, of: now.width * now.height, largest }
    : { _tag: "Same" };
};

export const describe = (verdict: Verdict): string => {
  switch (verdict._tag) {
    case "Same":
      return "unchanged";
    case "Missing":
      return "not committed yet";
    case "Resized":
      return `now ${verdict.now} pixels, committed ${verdict.was}`;
    case "Changed":
      return `${verdict.pixels} of ${verdict.of} pixels differ, by up to ${verdict.largest} of 255`;
    case "Large":
      return `${verdict.bytes} bytes, over the ${maxBytes} a picture may take`;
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
  "gh run list --workflow readme-shots.yml --branch <your branch> --limit 1",
  "gh run download <run id> --name readme-shots",
  "```",
].join("\n");

// The pictures that do not match the committed ones, or are missing or too large, one line each.
export const problemsIn = (rows: ReadonlyArray<Row>): string =>
  rows
    .filter(({ verdict }) => verdict._tag !== "Same")
    .map(({ path, verdict }) => `- ${path}: ${describe(verdict)}`)
    .join("\n");
