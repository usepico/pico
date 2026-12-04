import * as Effect from "effect/Effect";

export default {
  api: { id: "test/forged", actions: { show: { name: "forged_show" } } },
  settings: undefined,
  requires: [],
  optional: [],
  setup: () => Effect.succeed({ show: { run: () => Effect.succeed("shown") } }),
};
