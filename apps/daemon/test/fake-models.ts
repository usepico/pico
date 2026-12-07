// A daemon whose pico/models sends every model request to the HTTP double at PICO_TEST_MODEL_URL.
import { modelsPlugin } from "@pico/plugin-models";
import { maxRequestBytes } from "@pico/protocol";
import { runDaemon } from "@pico/daemon";

const url = Bun.env.PICO_TEST_MODEL_URL ?? "";

runDaemon({
  idleSeconds: 120,
  maxRequestBytes,
  models: modelsPlugin({
    fetch: (input, init) => {
      const target = new URL(input instanceof Request ? input.url : input);
      // pi-ai hands its proxy to each request; the double runs on this machine.
      return Bun.fetch(`${url}${target.pathname}${target.search}`, { ...init, proxy: undefined });
    },
  }),
});
