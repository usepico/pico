import * as Effect from "effect/Effect";
import { ComposerUiApi } from "@usepico/composer-ui/api";
import { Plugin } from "@usepico/kernel-api";
import { MentionsApi } from "@usepico/mentions/api";
import { UiApi } from "@usepico/ui/api";
import { MentionsUiApi } from "./api.ts";

export const mentionsUi = Plugin.define(MentionsUiApi, {
  requires: [UiApi, ComposerUiApi, MentionsApi],
  setup: () => Effect.succeed({}),
});

export default mentionsUi;
