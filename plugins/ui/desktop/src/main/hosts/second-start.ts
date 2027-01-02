import * as Schema from "effect/Schema";

// What an app that finds another one running tells it, through additionalData of requestSingleInstanceLock, and not
// through its arguments, whose --home may be relative to a folder only the second one knows.
export const SecondStart = Schema.Struct({
  // The absolute home the second start resolved from its --home, or null when it was given none.
  home: Schema.NullOr(Schema.String),
  // Whether it was started with --background, which asks for the window to stay where it is.
  background: Schema.Boolean,
});
export type SecondStart = typeof SecondStart.Type;

export const decodeSecondStart = Schema.decodeUnknownOption(SecondStart);
