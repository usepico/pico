import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

export class UsageError extends Schema.TaggedError<UsageError, { readonly brand: unique symbol }>()(
  "UsageError",
  { message: Schema.String },
) {}

const usage = (message: string) => Effect.fail(new UsageError({ message }));

const unexpected = (arg: string) =>
  usage(arg.startsWith("-") ? `unknown option '${arg}'` : `unexpected argument '${arg}'`);

const homeArgument = (args: ReadonlyArray<string>) => {
  const [flag, value, extra] = args;
  if (flag === undefined) return Effect.succeedNone;
  if (flag !== "--home") return unexpected(flag);
  if (value === undefined || value === "") return usage("option '--home' requires an argument");
  if (extra === "--home") return usage("option '--home' cannot be given twice");
  if (extra !== undefined) return unexpected(extra);
  return Effect.succeedSome(value);
};

export const homeOf = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const given = yield* homeArgument(args);
    if (Option.isSome(given)) return path.resolve(given.value);
    const env = yield* Config.option(Config.String("PICO_HOME"));
    if (Option.isSome(env) && env.value !== "") return path.resolve(env.value);
    return path.join(yield* Config.String("HOME"), ".pico-next");
  });
