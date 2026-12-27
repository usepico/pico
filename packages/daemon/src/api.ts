import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Started } from "@usepico/page-build/page";
import { PhonePage } from "@usepico/page-build/phone-page";

export const Restarting = Schema.TaggedStruct("Restarting", {});

export const DaemonApi = Plugin.api("pico/daemon", {
  actions: {
    restart: Action.define({
      description:
        "Restart the pico daemon: answer Restarting, then shut every plugin down, which ends every open call, subscription and client connection, and exit with code 3, so pico-launcher starts the home's current version again; a daemon pico-launcher did not start stays stopped. However often it is called, the daemon restarts once; a call made while it shuts down may end interrupted instead of answering.",
      output: Restarting,
    }),
    plugins: Action.define({
      description:
        "Answers what this start of the daemon made of each plugin, pico's own and the user's: whether it is on, or why it is off and whether that is a problem rather than a choice in pico.toml or of the plugin itself. page is the id of the page this start built for pico's windows, which stays the same as long as pico and what the page is built from do; a window that shows another one opens it again. A call waits until every plugin has started and that page is the one a window opens, so a plugin's setup must not call this.",
      output: Started,
      // As long as pico-launcher gives a start to become ready.
      timeout: Duration.seconds(90),
    }),
    page: Action.define({
      description:
        "Answers the page the phone app shows for the page this start built, the one pico/daemon/plugins names: its id and each file of its phone shell with the sha256 and size of its bytes. The app fetches the files with pico/daemon/page-file and uses a file only when both match. Like pico/daemon/plugins, a call waits until the start is ready, so a plugin's setup must not call it.",
      output: PhonePage,
      timeout: Duration.seconds(90),
    }),
    "page-file": Action.define({
      description:
        "Answers the bytes, in base64, of one file of the phone shell of a page, by the id and path pico/daemon/page lists. Answers Refused instead of failing when this home has no page with that id, as after pico built another and removed it, or when the page lists no file at that path; the caller then asks pico/daemon/page again. Only the current page and the one before it are kept.",
      input: Schema.Struct({ id: Schema.String, path: Schema.String }),
      output: Schema.Union([
        Schema.TaggedStruct("File", { base64: Schema.String }),
        Schema.TaggedStruct("Refused", {
          reason: Schema.Literals(["no such page", "no such file"]),
        }),
      ]),
    }),
  },
});
