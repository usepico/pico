import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Started } from "@usepico/page-build/page";

const startTimeout = Duration.seconds(90);

export const Restarting = Schema.TaggedStruct("Restarting", {});

const Switched = Schema.TaggedStruct("Switched", {});
const Refused = Schema.TaggedStruct("Refused", { message: Schema.String });

const SwitchRow = Schema.Struct({
  package: Schema.String,
  name: Schema.NullOr(Schema.String),
  requires: Schema.NullOr(Schema.Array(Schema.String)),
  enabled: Schema.Boolean,
  enabledAtStart: Schema.Boolean,
});
export type SwitchRow = typeof SwitchRow.Type;

const Switches = Schema.TaggedStruct("Switches", { plugins: Schema.Array(SwitchRow) });
const Unreadable = Schema.TaggedStruct("Unreadable", { message: Schema.String });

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
    switch: Action.define({
      description:
        'Turn plugins on or off in user/pico.toml for the next start, by package, such as { "@usepico/fold": false, "@acme/notes": true }. It sets enabled in each package\'s [plugins."<package>"] table and changes no other byte of the file, and a plugin that is running keeps running until pico restarts. A plugin is turned off like any other, pico\'s own included. Answers Switched once the file is written, which is also when every package already had the wanted value and the file stays as it was. Answers Refused with a message, writing nothing, when a package is not one that plugins lists, when pico.toml does not parse, or when a package\'s enabled is set in a form this call cannot change safely, such as a dotted key or an inline table; the message names it and tells the user to edit the file. One call writes all of its changes or none, and two calls at once both land. Waits until pico/daemon has started, so a plugin\'s setup must not call this.',
      input: Schema.Record(Schema.String, Schema.Boolean),
      output: Schema.Union([Switched, Refused]),
      timeout: startTimeout,
    }),
    switches: Action.define({
      description:
        "Answers, for each package plugins lists, whether user/pico.toml chooses it on now and whether it chose it on when this start read it, to show which plugins wait for a restart: those where enabled and enabledAtStart differ. Both are what pico.toml chooses, not whether the plugin runs: a plugin that is off for a problem, because a plugin it requires is off, or in a restricted start, does not wait for a restart while pico.toml says what it said at the start. Without an enabled key the plugin's own default decides, and the default of a plugin whose code did not load counts as on. A bad value of enabled is not on. requires lists the plugin names, such as pico/models, that the plugin requires, or is null when its code did not load, so its requirements are unknown; name is null only for a user plugin that did not load. Reads pico.toml at each call, and answers Unreadable with the reason, and no rows, when it does not parse. Waits until pico/daemon has started, so a plugin's setup must not call this.",
      output: Schema.Union([Switches, Unreadable]),
      timeout: startTimeout,
    }),
  },
});
