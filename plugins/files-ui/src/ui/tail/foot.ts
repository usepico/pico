import { textLimit } from "../../schemas.ts";
import { mebibytes } from "../size.ts";
import { partLimit } from "./part.ts";

export const tools = [
  { id: "start", label: "Start", name: "Go to start" },
  { id: "end", label: "End", name: "Go to end" },
] as const;

// What the line under a text says of the bytes on screen, never of what was asked for.
export const noteOf = (
  shown:
    | { readonly part: "start" }
    | { readonly part: "end"; readonly bytes: number; readonly stopped: boolean },
  size: number,
) =>
  shown.part === "start"
    ? `Showing the first ${mebibytes(textLimit)} of ${mebibytes(size)}.`
    : shown.stopped
      ? `Showing ${mebibytes(shown.bytes)} of ${mebibytes(size)}. Newer lines are not shown.`
      : `Showing the last ${mebibytes(shown.bytes)} of ${mebibytes(size)}.`;

// A reader who is scrolled up does not take lines into a part that holds partLimit.
export const stopped = (following: boolean, bytes: number, end: number, size: number) =>
  !following && bytes >= partLimit && size > end;
