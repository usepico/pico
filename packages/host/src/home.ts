import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

export const dataDir = (home: string, pkg: string) => `${home}/data/${pkg}`;

export const defaultHome = Effect.gen(function* () {
  const path = yield* Path.Path;
  const env = yield* Config.option(Config.String("PICO_HOME"));
  if (Option.isSome(env)) return path.resolve(env.value);
  return path.join(yield* Config.String("HOME"), ".pico-next");
});
