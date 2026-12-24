import * as Data from "effect/Data";

// Why a URL cannot be read, as a clause that follows `<url> cannot be read: `.
export class Refused extends Data.TaggedError("Refused")<{ readonly why: string }> {}

export const firstSentence = (message: string) => message.trim().split(/\.(?:\s|$)/u)[0] ?? "";
