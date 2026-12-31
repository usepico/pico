import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { PinsApi } from "@usepico/pins/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";
import { failedText, isMissing } from "../failed.ts";

const PinList = Schema.Array(SessionId);
export type Pinned = typeof PinList.Type;
export const noPins: Pinned = [];

// The sessions pico/pins lists, oldest pin first. The device keeps the last list, and a failure after one leaves
// it. Without pico/pins the list is empty at once. Any failure waits for the list of sessions, which comes anew
// at each connection, and asks again.
export class Pins extends Query.StreamService<Pins>()("pico/workspaces-ui/Pins", {
  success: PinList,
  error: Schema.String,
  persist: true,
}) {}

export const pins = Pins.toLayer(
  Daemon.useSync((daemon) => () => {
    const listed = daemon.subscribe(PinsApi.actions.list, {});
    const known = Stream.concat(
      Stream.fromEffect(
        Effect.map(Pins.peek({}), (list) => AsyncResult.getOrElse(list, (): Pinned => noPins)),
      ),
      Stream.never,
    );
    const ask = listed.pipe(
      Stream.catch((failed) =>
        isMissing(failed) ? Stream.concat(Stream.succeed(noPins), Stream.never) : known,
      ),
    );
    const again = daemon
      .subscribe(TranscriptApi.actions.sessions, {})
      .pipe(Stream.switchMap(() => ask));
    return listed.pipe(
      Stream.catch((failed) =>
        isMissing(failed) ? Stream.concat(Stream.succeed(noPins), again) : again,
      ),
      Stream.mapError(failedText),
    );
  }),
);

const waitForPins = 500;

export interface PinsStart {
  settled: boolean;
}

// The pins decide the group of every session, so at a window's start the groups wait for a list that pico has
// sent, and not for the saved one, which another device may have left behind. After the wait they use the saved
// list, or none. Once either has happened, every value passes at once: a later disconnect or a switch of the
// grouping keeps the last pins without waiting, and pins that come after the wait move rows as any change from
// outside the user's own action does.
export const pinsSoon = (start: PinsStart) =>
  Stream.suspend(() => {
    type Event = { late: false; result: AsyncResult.AsyncResult<Pinned, string> } | { late: true };
    const late = Stream.fromEffect(
      Effect.sleep(start.settled ? "0 millis" : `${waitForPins} millis`),
    ).pipe(Stream.map((): Event => ({ late: true })));
    const from = Stream.map(Pins.changes({}), (result): Event => ({ late: false, result }));
    let emitted = false;
    let latest: AsyncResult.AsyncResult<Pinned, string> = AsyncResult.initial();
    return Stream.merge(from, late).pipe(
      Stream.filterMap((event) => {
        if (event.late) {
          if (emitted) return Result.failVoid;
          start.settled = true;
          emitted = true;
          return Result.succeed(latest);
        }
        latest = event.result;
        if (!AsyncResult.isWaiting(event.result)) start.settled = true;
        if (!start.settled) return Result.failVoid;
        emitted = true;
        return Result.succeed(latest);
      }),
    );
  });
