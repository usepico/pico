import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Host from "@pico/host";
import { builtins } from "./builtins.ts";
import { reported } from "./exit-code.ts";
import { holdHomeLock } from "./home-lock.ts";

export const daemon = (home: string) =>
  Effect.gen(function* () {
    yield* holdHomeLock(home);
    const host = yield* Layer.build(Host.layer({ home, plugins: builtins }));
    yield* Console.log(Host.reportText(Context.get(host, Host.Report)));
    yield* Console.log("pico-daemon ready");
    return yield* Effect.never;
  }).pipe(Effect.scoped, Effect.onError(reported));
