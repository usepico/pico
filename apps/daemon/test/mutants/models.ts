const models = "apps/daemon/src/models.test.ts";
const runs =
  "runs a session on main's model: the model calls an eager action and replies, and the next input replays the run with its signed thinking";

export default [
  {
    id: "the daemon hands host no pico/models",
    file: "apps/daemon/src/daemon.ts",
    find: ", picoPlugin, options.models ?? models];",
    replace: ", picoPlugin];",
    catcher: { test: models, title: runs },
  },
];
