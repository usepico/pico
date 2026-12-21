import * as Effect from "effect/Effect";
import { Hooks } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { SessionsApi } from "./api.ts";

// The build writes dist/ui.js beside dist/index.js, which this module is bundled into.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

export const offerBundle = Hooks.on(
  UiApi.hooks.bundles,
  (bundles) => Effect.succeed([...bundles, { plugin: SessionsApi.name, file }]),
  { stage: "extend" },
);
