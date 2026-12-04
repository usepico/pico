import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Quiet = Plugin.api("test/quiet", {});

export default Plugin.define(Quiet, { setup: () => Effect.logInfo(`${Quiet.id} set up`) });
