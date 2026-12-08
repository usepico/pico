import * as EffectContext from "effect/Context";

interface PluginDataShape {
  readonly dir: string;
}

export class PluginData extends EffectContext.Service<PluginData, PluginDataShape>()(
  "@pico/kernel-api/PluginData",
) {
  static readonly dir = PluginData.useSync((data) => data.dir);
}
