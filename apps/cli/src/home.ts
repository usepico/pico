import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Effect from "effect/Effect";
import { resolveHome } from "@pico/protocol";

export const HomeFlag = GlobalFlag.Setting("home")({
  flag: Flag.String("home").pipe(
    Flag.optional,
    Flag.withMetavar("<dir>"),
    Flag.withDescription("The pico home of the daemon; else PICO_HOME, else ~/.pico-next"),
  ),
});

export const home = Effect.gen(function* () {
  return yield* resolveHome(yield* HomeFlag);
});
