import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

const BoardApi = Plugin.api("acme/board", {});

export default Plugin.define(BoardApi, { setup: () => Effect.succeed({}) });
