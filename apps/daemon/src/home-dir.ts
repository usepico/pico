import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import { resolveHome } from "@pico/protocol";

export class BadArguments extends Schema.TaggedError<
  BadArguments,
  { readonly brand: unique symbol }
>()("BadArguments", { message: Schema.String }) {}

const homeArgument = (args: ReadonlyArray<string>) => {
  if (args.length === 0) return Effect.succeedNone;
  const [flag, home, ...rest] = args;
  return flag === "--home" && home !== undefined && rest.length === 0
    ? Effect.succeedSome(home)
    : Effect.fail(
        new BadArguments({
          message: `pico-daemon takes only --home <dir>, but it got ${args.join(" ")}`,
        }),
      );
};

export const homeDir = Effect.gen(function* () {
  return yield* resolveHome(yield* homeArgument(yield* (yield* Stdio.Stdio).args));
});
