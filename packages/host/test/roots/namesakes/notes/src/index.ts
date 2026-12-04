import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Notes = Plugin.api("pico/notes", {});

export default Plugin.define(Notes, { setup: () => Effect.logInfo(`${Notes.id} set up`) });
