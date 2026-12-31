import { registerPlugin } from "@capacitor/core";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HostsView, type RenameProblem } from "../page/api.ts";
import type { AppShell } from "./service/hosts.ts";

// A call.resolve() without data answers undefined.
type Text = { readonly text: string } | undefined;

// ios/App/App/HostsPlugin.swift.
const Native = registerPlugin<{
  readonly list: () => Promise<unknown>;
  readonly add: (value: { readonly pairing: string }) => Promise<void>;
  readonly rename: (value: { readonly hostId: string; readonly name: string }) => Promise<void>;
  readonly remove: (value: { readonly hostId: string }) => Promise<void>;
  readonly restore: () => Promise<void>;
  readonly show: (value: { readonly hostId: string }) => Promise<void>;
  readonly close: () => Promise<void>;
  readonly readAgain: () => Promise<void>;
  readonly startOver: () => Promise<void>;
  readonly scan: () => Promise<Text>;
  readonly deviceName: () => Promise<{ readonly name: string }>;
  readonly pendingLink: () => Promise<{ readonly url?: string } | undefined>;
  readonly addListener: (
    event: "changed" | "link" | "opened",
    listener: () => void,
  ) => Promise<unknown>;
}>("Hosts");

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const scanProblem = (error: unknown) => {
  const code = Predicate.hasProperty(error, "code") ? error.code : undefined;
  if (code === "noCamera") return "This device has no camera. Paste the link instead.";
  if (code === "denied")
    return "pico may not use the camera. Allow it for pico in the Settings app, or paste the link instead.";
  return `The camera did not start: ${messageOf(error)}. Paste the link instead.`;
};

const call = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: messageOf });

const heard = (event: "changed" | "link" | "opened") =>
  Stream.callback<void>((queue) =>
    call(() => Native.addListener(event, () => Queue.offerUnsafe(queue, undefined))).pipe(
      Effect.ignore,
    ),
  );

export const nativeApp: AppShell = {
  state: call(() => Native.list()).pipe(
    Effect.flatMap((answer) => Schema.decodeUnknownEffect(HostsView)(answer)),
    Effect.mapError(messageOf),
  ),
  changes: Stream.merge(heard("changed"), heard("opened")),
  add: (pairing) => call(() => Native.add({ pairing })),
  rename: (hostId, name) =>
    Effect.tryPromise({
      try: () => Native.rename({ hostId, name }),
      catch: (error): RenameProblem =>
        Predicate.hasProperty(error, "code") && error.code === "taken"
          ? { _tag: "Taken", name: name.trim() }
          : { _tag: "Failed", problem: messageOf(error) },
    }),
  remove: (hostId) => call(() => Native.remove({ hostId })),
  restore: call(() => Native.restore()),
  show: (hostId) => call(() => Native.show({ hostId })),
  close: call(() => Native.close()),
  readAgain: call(() => Native.readAgain()),
  startOver: call(() => Native.startOver()),
  deviceName: Effect.tryPromise(() => Native.deviceName()).pipe(
    Effect.map(({ name }) => name),
    Effect.orElseSucceed(() => "iPhone"),
  ),
  scan: Effect.tryPromise({ try: () => Native.scan(), catch: scanProblem }).pipe(
    Effect.map((answer) => answer?.text),
  ),
  // The listener comes before the first read, so that a link between the two is not missed. A link is taken once: the
  // app gives it to the first call after it arrived.
  links: Stream.callback<string>((links) =>
    Effect.gen(function* () {
      const take = () =>
        Native.pendingLink().then((answer) => {
          if (answer?.url !== undefined) Queue.offerUnsafe(links, answer.url);
        });
      yield* Effect.ignore(call(() => Native.addListener("link", () => void take())));
      yield* Effect.ignore(call(take));
    }),
  ),
};
