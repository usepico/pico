import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Loose = Plugin.api("test/loose", {});

export default Plugin.define(Loose, { setup: () => Effect.logInfo(`${Loose.id} set up`) });
