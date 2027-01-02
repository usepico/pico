import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import { DaemonApi } from "@usepico/daemon/api";
import { SettingsApi } from "@usepico/settings/api";
import type { Daemon, DaemonFailed } from "@usepico/ui/client";
import { changedEvent } from "./model/stored.ts";
import { PluginsMessage, SettingsMessage, SharedMessage } from "./state.ts";

type Link = Context.Service.Shape<typeof Daemon>;

const { actions: settings } = SettingsApi;
const { actions: daemonActions } = DaemonApi;

const textOf = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

const polled = (link: Link) =>
  Effect.gen(function* () {
    const started = yield* Effect.result(link.call(daemonActions.plugins, {}));
    if (Result.isFailure(started)) {
      const offline = started.failure._tag === "Offline";
      return SharedMessage.Polled({
        connected: !offline,
        statuses: null,
        restricted: null,
        switches: null,
        failed: offline ? null : textOf(started.failure),
      });
    }
    const switches = yield* Effect.result(link.call(daemonActions.switches, {}));
    return SharedMessage.Polled({
      connected: Result.isSuccess(switches) || switches.failure._tag !== "Offline",
      statuses: started.success.plugins,
      restricted: started.success.restricted,
      switches: Result.isSuccess(switches) ? switches.success : null,
      failed: Result.isFailure(switches) ? textOf(switches.failure) : null,
    });
  });

// Each second asks pico whether it is there, what each plugin made of its start and which plugins pico.toml
// chooses. A subscription says nothing while pico is gone, a call does.
export const poll = (link: Link) =>
  Stream.fromEffect(Effect.void).pipe(
    Stream.repeat(Schedule.spaced("1 second")),
    Stream.mapEffect(() => polled(link)),
  );

const listed = (link: Link) =>
  link.call(settings.list, {}).pipe(
    Effect.map((rows) => SharedMessage.Listed({ rows })),
    Effect.catch((failed) => Effect.succeed(SharedMessage.ListFailed({ text: textOf(failed) }))),
  );

// Asks for the rows until pico answers, a second apart. A call that fails says so, and the next watch item
// cancels the wait.
const untilListed = (link: Link): Stream.Stream<typeof SharedMessage.Type> =>
  Stream.unwrap(
    Effect.map(listed(link), (message) =>
      message._tag === "Listed"
        ? Stream.make(message)
        : Stream.make(message).pipe(
            Stream.concat(
              Stream.fromEffect(Effect.sleep("1 second")).pipe(
                Stream.flatMap(() => untilListed(link)),
              ),
            ),
          ),
    ),
  );

// The settings, listed again at each save anywhere and each time a connection opens, which also tells of
// a pico that came back with other settings.
export const rows = (link: Link) =>
  link.subscribe(settings.watch, { keys: null }).pipe(
    Stream.switchMap(() => untilListed(link)),
    Stream.catch(() => Stream.empty),
    Stream.repeat(Schedule.spaced("1 second")),
  );

let lastTicket = 0;

// Asked for at the start of each list, so that a list never replaces one asked for after it.
const listedSecrets = (link: Link) =>
  Effect.suspend(() => {
    const ticket = (lastTicket += 1);
    return link.call(settings.secrets, {}).pipe(
      Effect.map((rows) => SettingsMessage.SecretsListed({ rows, ticket })),
      Effect.catch((failed) =>
        Effect.succeed(SettingsMessage.SecretsListFailed({ text: textOf(failed) })),
      ),
    );
  });

const untilSecretsListed = (link: Link): Stream.Stream<typeof SettingsMessage.Type> =>
  Stream.unwrap(
    Effect.map(listedSecrets(link), (message) =>
      message._tag === "SecretsListed"
        ? Stream.make(message)
        : Stream.make(message).pipe(
            Stream.concat(
              Stream.fromEffect(Effect.sleep("5 seconds")).pipe(
                Stream.flatMap(() => untilSecretsListed(link)),
              ),
            ),
          ),
    ),
  );

// The secrets, listed when the page opens and each time a connection opens again, apart from the settings so
// that a keychain that does not answer holds nothing else back. No timer: every list reads the keychain, which
// may ask the person at the OS. A list whose call failed is asked for again; one that came back with a row
// whose keychain read failed is not. Watching no key answers once for each connection and never for a save,
// and the stream goes on across connections, so each item starts a list.
export const secretRows = (link: Link) =>
  link.subscribe(settings.watch, { keys: [] }).pipe(
    Stream.switchMap(() => untilSecretsListed(link)),
    Stream.catch(() => Stream.empty),
    Stream.repeat(Schedule.spaced("1 second")),
  );

// What another tab of this window did to the unsaved changes or the restart.
export const kept = Stream.fromEventListener(globalThis, changedEvent).pipe(
  Stream.map(() => SharedMessage.Kept()),
);

const noticeFor = "1600 millis";

export const Wait = Command.make(
  "pico/settings-ui/Wait",
  { args: { what: Schema.Literals(["saved"]) } },
  ({ what }) => Effect.sleep(noticeFor).pipe(Effect.as(SharedMessage.NoticeEnded({ what }))),
);

// Ends the notice that pico is back, in the page that shows it, also one that loaded while it was shown.
export const backNotice = Stream.fromEffect(
  Effect.sleep(noticeFor).pipe(Effect.as(SharedMessage.NoticeEnded({ what: "back" }))),
);

const failedSave = (failed: DaemonFailed) =>
  SharedMessage.SaveFailed({
    unanswered: failed.mayHaveRun === true,
    text: failed._tag === "Offline" ? "pico is not connected." : failed.message,
  });

// What pico lists after a save or remove, which may or may not have landed, with its ticket.
const listedAfter = (link: Link) =>
  Effect.suspend(() => {
    const ticket = (lastTicket += 1);
    return Effect.map(
      Effect.option(link.call(settings.secrets, {})),
      (rows) => [Option.getOrNull(rows), ticket] as const,
    );
  });

export const commandsOver = (link: Link) => ({
  ListSecrets: Command.make("pico/settings-ui/ListSecrets", { args: {} }, () =>
    untilSecretsListed(link).pipe(
      Stream.filter((message) => message._tag === "SecretsListed"),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    ),
  ),
  SaveSettings: Command.make(
    "pico/settings-ui/SaveSettings",
    {
      args: { set: Schema.Record(Schema.String, Schema.Json), reset: Schema.Array(Schema.String) },
    },
    ({ set, reset }) =>
      Effect.gen(function* () {
        const answer = yield* link.call(settings.save, { set, reset });
        if (answer._tag === "Refused")
          return SettingsMessage.RefusedSettings({ problems: answer.problems });
        const rows = yield* Effect.option(link.call(settings.list, {}));
        return SettingsMessage.SavedSettings({ rows: Option.getOrNull(rows) });
      }).pipe(Effect.catch((failed) => Effect.succeed(failedSave(failed)))),
  ),
  SaveSecret: Command.make(
    "pico/settings-ui/SaveSecret",
    {
      args: {
        key: Schema.String,
        value: Schema.NullOr(Schema.String),
        id: Schema.Int,
      },
    },
    ({ key, value, id }) =>
      Effect.gen(function* () {
        yield* link.call(settings["save-secret"], { key, value });
        const [rows, ticket] = yield* listedAfter(link);
        return SettingsMessage.SavedSecret({ key, id, rows, ticket });
      }).pipe(
        Effect.catch((failed) =>
          Effect.map(
            failed._tag === "Offline" ? Effect.succeed([null, 0] as const) : listedAfter(link),
            ([rows, ticket]) =>
              SettingsMessage.FailedSecret({
                key,
                id,
                rows,
                ticket,
                text:
                  failed._tag === "Offline"
                    ? "pico is not connected."
                    : failed.mayHaveRun === true
                      ? "pico did not answer, so the change may still have been saved."
                      : failed.message,
              }),
          ),
        ),
      ),
  ),
  SavePlugins: Command.make(
    "pico/settings-ui/SavePlugins",
    { args: { changes: Schema.Record(Schema.String, Schema.Boolean) } },
    ({ changes }) =>
      Effect.gen(function* () {
        const answer = yield* link.call(daemonActions.switch, changes);
        if (answer._tag === "Refused")
          return PluginsMessage.RefusedSwitch({ message: answer.message });
        const switches = yield* Effect.option(link.call(daemonActions.switches, {}));
        return PluginsMessage.SwitchedPlugins({ switches: Option.getOrNull(switches) });
      }).pipe(Effect.catch((failed) => Effect.succeed(failedSave(failed)))),
  ),
  Restart: Command.make("pico/settings-ui/Restart", { args: {} }, () =>
    link.call(daemonActions.restart, {}).pipe(
      Effect.map((answer) =>
        answer._tag === "Refused"
          ? SharedMessage.RestartFailed({ text: answer.message })
          : Component.noop,
      ),
      Effect.catch((failed) =>
        Effect.succeed(
          failed.mayHaveRun === true
            ? Component.noop
            : SharedMessage.RestartFailed({
                text: failed._tag === "Offline" ? "pico is not connected." : failed.message,
              }),
        ),
      ),
    ),
  ),
});

const focusable = "input, select, textarea, button, [tabindex]";

// The element of this page that carries data-field with this name, or what is focusable inside it, with its row
// scrolled clear of the search above and the bar below, or the page itself for no name. Looks for a moment,
// because the update that asks for the focus may still be drawing the field.
export const Focus = Command.make(
  "pico/settings-ui/Focus",
  { args: { root: Schema.String, field: Schema.NullOr(Schema.String) } },
  ({ root, field }) =>
    Effect.gen(function* () {
      for (let tries = 0; tries < 20; tries += 1) {
        const page = [...document.querySelectorAll("[data-settings-ui]")].find(
          (each) => each.getAttribute("data-settings-ui") === root,
        );
        const found =
          field === null
            ? page
            : [...(page?.querySelectorAll("[data-field]") ?? [])].find(
                (each) => each.getAttribute("data-field") === field,
              );
        if (found !== undefined) {
          const target = found.matches(focusable)
            ? found
            : (found.querySelector(focusable) ?? found);
          (target as HTMLElement).focus({ preventScroll: true });
          found.closest("[data-setting]")?.scrollIntoView({ block: "nearest" });
          target.scrollIntoView({ block: "nearest" });
          return Component.noop;
        }
        yield* Effect.sleep("16 millis");
      }
      return Component.noop;
    }),
);
