import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { DaemonApi } from "@usepico/daemon/api";
import { type Device, DevicesApi } from "@usepico/devices/api";
import { Daemon } from "@usepico/ui/client";
import { reasonOf } from "./commands.ts";
import { Message } from "./model.ts";

const relayPackage = "@usepico/relay";

// pico/devices answers while pico/relay is off, so each list is checked against what this start of pico
// made of pico/relay, which a restart changes.
const listed = (phones: ReadonlyArray<Device>) =>
  Daemon.use((daemon) => daemon.call(DaemonApi.actions.plugins, {})).pipe(
    Effect.map(({ plugins }) =>
      plugins.find((row) => row.package === relayPackage)?.status._tag === "On"
        ? Message.Listed({ phones })
        : Message.FailedList({ reason: "pico/relay is off" }),
    ),
  );

// A subscription that failed starts again on no later connection.
export const lists = Stream.unwrap(
  Daemon.useSync((daemon) => daemon.subscribe(DevicesApi.actions.watch, {})),
).pipe(
  Stream.mapEffect(listed),
  Stream.catch((failed) => Stream.succeed(Message.FailedList({ reason: reasonOf(failed) }))),
  Stream.repeat(Schedule.spaced("2 seconds")),
);

// A subscription sends nothing while pico is not connected, but a call says so.
export const notConnected = Daemon.use((daemon) =>
  daemon.call(DevicesApi.actions.devices, {}),
).pipe(
  Effect.delay("1 second"),
  Effect.match({ onSuccess: () => false, onFailure: ({ _tag }) => _tag === "Offline" }),
  Effect.repeat({ until: (offline) => offline }),
  Effect.as(Message.NotConnected()),
  Stream.fromEffect,
);
