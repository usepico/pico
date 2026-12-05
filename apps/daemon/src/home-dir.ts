import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";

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
  const path = yield* Path.Path;
  const given = yield* homeArgument(yield* (yield* Stdio.Stdio).args);
  if (Option.isSome(given)) return path.resolve(given.value);
  const env = yield* Config.option(Config.String("PICO_HOME"));
  if (Option.isSome(env)) return path.resolve(env.value);
  return path.join(yield* Config.String("HOME"), ".pico-next");
});
