import { Action, Plugin } from "@usepico/kernel-api";
import { ModelsApi } from "@usepico/models/api";

const { input, output, timeout } = ModelsApi.actions.reply;

export const PiApi = Plugin.api("pico/pi", {
  actions: {
    reply: Action.command({
      description:
        "Send one request through pi-ai to a model pico/pi registers with pico/models, and answer its reply. pico/models/reply calls it; call that instead, which checks the model and its effort first. This action fails when pi-catalog lacks the model or pico/pi does not support it, and does not check the effort. Answers as pico/models/reply does: a missing, sealed or refused login is Rejected, with a message naming what to do.",
      timeout,
      input,
      output,
    }),
  },
});
