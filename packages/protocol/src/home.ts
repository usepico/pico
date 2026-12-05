import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

export const resolveHome = (given: Option.Option<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    if (Option.isSome(given)) return path.resolve(given.value);
    const env = yield* Config.option(Config.String("PICO_HOME"));
    if (Option.isSome(env)) return path.resolve(env.value);
    return path.join(yield* Config.String("HOME"), ".pico-next");
  });
