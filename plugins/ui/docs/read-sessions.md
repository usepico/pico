# Read sessions and call pico

A page half never opens a connection. It asks for what it needs through three services of `@usepico/ui/client`.

## Call an action of pico

`Daemon` calls an action of pico/server, and subscribes to one that streams. It fails with `DaemonFailed`.

```ts
class Ask extends Command.Service<Ask>()("me/notes/Ask", {
  success: Schema.Int,
  error: Schema.String,
}) {}

const ask = Ask.toLayer(
  Daemon.useSync((daemon) => () => Effect.mapError(daemon.call(Api.actions.ask, {}), String)),
);
```

| `DaemonFailed`                  | Means                                                                                                                                                                                                                            |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Failed` with `message`         | pico answered with an error, or the window could not encode the input or decode the answer (`mayHaveRun` is then true for the answer). `invalid: true` marks the reason Invalid, such as an action no plugin that is on defines. |
| `Offline` with `reason`         | There is no connection to pico.                                                                                                                                                                                                  |
| either, with `mayHaveRun: true` | The call reached for pico and got no answer the window can read. A command that is not safe to repeat waits for the user, who can check whether it ran.                                                                          |

## Read the entries of a session

`Entries` reads a session's entries as this device holds them. It also answers while pico is stopped, and it shares one subscription among all readers of a session.

- `of(session)` is a stream of every entry the device holds, and fails with `Deleted` once the session is deleted, or with `Failed` when the subscription to pico fails and the device has no saved copy of the session. While pico is offline and the device has no saved copy, it waits.
- `latest(session, kind)` is the newest entry of that kind, and null while the device holds none. When the session is deleted it gives null and ends.
- `load(session, seqs)` fetches content that the entries leave out. A model result and a tool result come without the content `pico/conversation-ui/outline` leaves out, until something fetches it with `load`. It reports `Loading`, `Offline` (it goes on once pico is back) or `Failed`.
- While the session's draft has a start, or is discarded, every reader waits, and gets the session once pico has it. [Drafts](drafts.md) explains the start.

## Keep bytes on the device

`Copies` keeps bytes under a key and a part, for your plugin and the pico the window is connected to. A copy is never shared with another plugin or another pico.

- All copies of all plugins and picos share one size limit, the device database's. When their total passes 100 MiB, the key used longest ago goes first, with all its parts. A part over 100 MiB is not kept. On the phone each pico has its own database.
- Every call answers, also when the device cannot store anything.
- The descriptions in [src/copies.ts](../src/copies.ts) say how `begin`, `put` and `delete` keep a read that started earlier from overwriting newer bytes.
