import * as Schema from "effect/Schema";
import type { EndState } from "@pico/plugin-jobs/api";

export const Ending = Schema.Union([
  Schema.TaggedStruct("Exited", { code: Schema.Int }),
  Schema.TaggedStruct("TimedOut", { seconds: Schema.Int }),
  Schema.TaggedStruct("Killed", { reason: Schema.String }),
  Schema.TaggedStruct("Lost", {}),
]);
export type Ending = typeof Ending.Type;

export const cancelled = "cancelled";
export const interrupted = "interrupted";

export const parseEnding = (text: string): Ending | undefined => {
  const line = text.trim();
  const space = line.indexOf(" ");
  const [word, rest] = space === -1 ? [line, ""] : [line.slice(0, space), line.slice(space + 1)];
  const number = /^-?\d+$/u.test(rest) ? Number(rest) : undefined;
  switch (word) {
    case "exited":
      return number === undefined ? undefined : { _tag: "Exited", code: number };
    case "timeout":
      return number === undefined ? undefined : { _tag: "TimedOut", seconds: number };
    case "killed":
      return { _tag: "Killed", reason: rest === "" ? "killed" : rest };
    default:
      return undefined;
  }
};

export const killedLine = (reason: string) => `killed ${reason}`;

export const lost: Ending = { _tag: "Lost" };

export const stateOf = (ending: Ending): EndState => {
  switch (ending._tag) {
    case "Exited":
      return ending.code === 0 ? "done" : "failed";
    case "TimedOut":
      return "failed";
    case "Killed":
      return ending.reason === cancelled ? "cancelled" : "failed";
    case "Lost":
      return "failed";
  }
};
