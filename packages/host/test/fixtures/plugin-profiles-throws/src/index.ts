import { Plugin } from "@usepico/kernel-api";

export default Plugin.define(Plugin.api("pico/profiles", {}), {
  setup: () => {
    throw new Error("cannot start");
  },
});
