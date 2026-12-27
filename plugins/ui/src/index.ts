import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "./api.ts";

export const ui = Plugin.define(UiApi, { setup: () => Effect.succeed({}) });

export default ui;
