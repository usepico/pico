import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { AutomationUiApi } from "@usepico/automation-ui/api";
import { ComposerUiApi } from "@usepico/composer-ui/api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { JobsApi } from "@usepico/jobs/api";
import { UiApi } from "@usepico/ui/api";
import { JobsUiApi } from "./api.ts";

export const jobsUi = Plugin.define(JobsUiApi, {
  requires: [UiApi, ComposerUiApi, ConversationUiApi, AutomationUiApi, JobsApi],
  setup: () => Effect.succeed({}),
});

export default jobsUi;
