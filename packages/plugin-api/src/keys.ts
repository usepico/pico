import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";

interface KeysShape {
  readonly changed: (key: string) => Effect.Effect<void>;
}

export class Keys extends EffectContext.Service<Keys, KeysShape>()("@pico/plugin-api/Keys") {
  static readonly changed = (...args: Parameters<KeysShape["changed"]>) =>
    Keys.use((keys) => keys.changed(...args));
}
