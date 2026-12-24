import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";

export const ServerApi = Plugin.api("pico/server", {
  actions: {
    ticket: Action.command({
      description:
        "Answer a websocket URL that opens one connection to pico/server, for a plugin that carries a client's traffic to it. The URL holds a ticket in place of the token in server.json: it works for the first connection within 10 seconds, only on this machine, and anyone who has it can connect. Waits until pico/server listens, and fails when it could not start to.",
      output: Schema.Struct({ url: Schema.String }),
    }),
  },
});
