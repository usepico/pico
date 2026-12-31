import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { DiffUiApi } from "@usepico/diff-ui/api";
import { FilesToolsApi } from "@usepico/files-tools/api";
import { UiApi } from "@usepico/ui/api";
import { EditUiApi } from "./api.ts";

export const editUi = Plugin.define(EditUiApi, {
  requires: [UiApi, ConversationUiApi, DiffUiApi, FilesToolsApi],
  setup: () => Effect.succeed({}),
});

export default editUi;
