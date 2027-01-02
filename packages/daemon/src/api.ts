import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Started, shellNames } from "@usepico/page-build/page";
import { ShellPage } from "@usepico/page-build/shell-page";

export { Restricted } from "@usepico/page-build/page";
export { failuresText, restrictedReason } from "./restricted.ts";

// As long as pico-launcher gives a start to become ready.
const startTimeout = Duration.seconds(90);

const Shell = Schema.Literals(shellNames);

export const Restarting = Schema.TaggedStruct("Restarting", {});

const Switched = Schema.TaggedStruct("Switched", {});
const Refused = Schema.TaggedStruct("Refused", { message: Schema.String });

const SwitchRow = Schema.Struct({
  package: Schema.String,
  name: Schema.NullOr(Schema.String),
  requires: Schema.NullOr(Schema.Array(Schema.String)),
  enabled: Schema.Boolean,
  enabledAtStart: Schema.Boolean,
  own: Schema.Boolean,
  description: Schema.NullOr(Schema.String),
});
export type SwitchRow = typeof SwitchRow.Type;

const Switches = Schema.TaggedStruct("Switches", { plugins: Schema.Array(SwitchRow) });
const Unreadable = Schema.TaggedStruct("Unreadable", { message: Schema.String });

export const DaemonApi = Plugin.api("pico/daemon", {
  actions: {
    restart: Action.define({
      description:
        "Restart the pico daemon. Reads user/pico.toml first, as a normal start of this release would, and answers Refused with the file and the problem when that start would be refused on it, such as a syntax error or an enabled that is not a boolean on an installed plugin; the daemon then keeps running and nothing changes, so show the message to the user. It checks pico.toml also when pico runs restricted, which reads no pico.toml itself. Otherwise answer Restarting, then shut every plugin down, which ends every open call, subscription and client connection, and exit with code 3, so pico-launcher starts a daemon again: the staged version when there is one, else the home's current version; a daemon pico-launcher did not start stays stopped. It does not check a version staged while pico runs: one whose start fails is retried after a wait, and once its third attempt has failed pico-launcher drops it at once and starts the current version. However often it is called, the daemon restarts once; a call made while it shuts down may end interrupted instead of answering.",
      output: Schema.Union([Restarting, Refused]),
    }),
    plugins: Action.define({
      description:
        "Answers what this start of the daemon made of each plugin, pico's own and the user's: whether it is on, or why it is off and whether that is a problem rather than a choice in pico.toml or of the plugin itself. In a restricted start, which reads no pico.toml, each plugin outside the fixed set pico then runs is off as a problem with restricted true and a short reason, the same for every one, and restricted says why the start is restricted. restricted is null in a normal start. Otherwise its id names this start, so that two restricted starts differ though pico-launcher left no record; failures holds each normal start that failed before this one, oldest first, and is empty when pico-launcher left no record that reads; home is the pico home and log the file of pico-launcher's log. The answer does not change while the daemon runs, also after pico/daemon/switch writes pico.toml. page is the id of the page this start built for pico's windows, which stays the same as long as pico and what the page is built from do; a window that shows another one opens it again. A call waits until every plugin has started and that page is the one a window opens, so a plugin's setup must not call this.",
      output: Started,
      timeout: startTimeout,
    }),
    switch: Action.define({
      description:
        'Turn plugins on or off in user/pico.toml for the next start, by package, such as { "@usepico/fold": false, "@acme/notes": true }. Sets enabled in each package\'s [plugins."<package>"] table and changes no other byte of the file; a running plugin keeps running until pico restarts. Answers Switched once the file is written, also when every package already had the wanted value. Answers Refused with a message, writing nothing, when a package is not one that plugins lists, when pico.toml does not parse, or when a package\'s enabled is set in a form this call cannot change safely, such as a dotted key or an inline table; the message names it and tells the user to edit the file. One call writes all of its changes or none, and two calls at once both land. A call waits until every plugin has started, so a plugin\'s setup must not call this.',
      input: Schema.Record(Schema.String, Schema.Boolean),
      output: Schema.Union([Switched, Refused]),
      timeout: startTimeout,
    }),
    switches: Action.define({
      description:
        "Answers, for each package plugins lists, whether user/pico.toml chooses it on now (enabled) and whether it chose it on when this start read it (enabledAtStart); a plugin waits for a restart when the two differ. Both are what pico.toml chooses, not whether the plugin runs, so a plugin that is off for a problem or because one it requires is off does not wait while pico.toml says what it said at the start. A restricted start reads no pico.toml, so enabledAtStart is what an empty pico.toml chooses there: a plugin that pico.toml turns off waits for a restart, and one outside the fixed set is off for the restricted start's reason. Without an enabled key the plugin's own default decides, and the default of a plugin whose code did not load counts as on; a bad value of enabled is not on. own is true for a plugin of pico's own and false for a user plugin, whatever scope its package has. description is what the package.json of the plugin says in one sentence for a person, or null when it says nothing, also for a plugin that is off or did not load. requires lists the plugin names, such as pico/models, that the plugin requires, or is null when its code did not load; name is null only for a user plugin that did not load. Reads pico.toml at each call, and answers Unreadable with the reason, and no rows, when it does not parse. A call waits until every plugin has started, so a plugin's setup must not call this.",
      output: Schema.Union([Switches, Unreadable]),
      timeout: startTimeout,
    }),
    page: Action.define({
      description:
        'Answers the page this start built, the one pico/daemon/plugins names: its id, and each file of the shell you name with the sha256 and size of its bytes. shell is "phone" when left out; "desktop" is what the desktop app shows. The desktop\'s list leaves out the window\'s own program, which no client is given. Fetch the files with pico/daemon/page-file and use a file only when both sha256 and size match. Like pico/daemon/plugins, a call waits until the start is ready, so a plugin\'s setup must not call it.',
      input: Schema.Struct({ shell: Schema.optionalKey(Shell) }),
      output: ShellPage,
      timeout: startTimeout,
    }),
    "page-file": Action.define({
      description:
        "Answers the bytes, in base64, of one file of a page's shell, by the id, shell and path pico/daemon/page lists; shell is \"phone\" when left out. Answers Refused instead of failing when this home has no page with that id, as after pico built another and removed it, or when the shell's list has no file at that path, as for a path outside the page or one of the window's own program files; the caller then asks pico/daemon/page again. Only the current page and the one before it are kept.",
      input: Schema.Struct({
        id: Schema.String,
        path: Schema.String,
        shell: Schema.optionalKey(Shell),
      }),
      output: Schema.Union([
        Schema.TaggedStruct("File", { base64: Schema.String }),
        Schema.TaggedStruct("Refused", {
          reason: Schema.Literals(["no such page", "no such file"]),
        }),
      ]),
    }),
  },
});
