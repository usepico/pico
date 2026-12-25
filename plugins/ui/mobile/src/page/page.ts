import { registerPlugin } from "@capacitor/core";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { deviceDb, importInPage } from "@usepico/ui-page/browser";
import { launchPhone } from "./phone.ts";

// A call.resolve() without data answers undefined.
type Text = { readonly text: string } | undefined;

// ios/App/App/ShellPlugin.swift.
const Shell = registerPlugin<{
  readonly readHome: () => Promise<Text>;
  readonly readPairing: () => Promise<Text>;
  readonly writePairing: (value: { readonly text: string }) => Promise<void>;
  readonly deviceName: () => Promise<{ readonly name: string }>;
  readonly scan: () => Promise<Text>;
  readonly addListener: (
    event: "link",
    listener: (link: { readonly url: string }) => void,
  ) => Promise<unknown>;
}>("Shell");

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const scanProblem = (error: unknown) => {
  const code = Predicate.hasProperty(error, "code") ? error.code : undefined;
  if (code === "noCamera") return "This device has no camera. Paste the link instead.";
  if (code === "denied")
    return "pico may not use the camera. Allow it for pico in the Settings app, or paste the link instead.";
  return `The camera did not start: ${messageOf(error)}. Paste the link instead.`;
};

launchPhone({
  shell: {
    readHomeFile: Effect.tryPromise({
      try: () => Shell.readHome(),
      catch: (error) => `the home file could not be read: ${messageOf(error)}`,
    }).pipe(Effect.map((answer) => answer?.text)),
    readPairing: Effect.tryPromise({ try: () => Shell.readPairing(), catch: messageOf }).pipe(
      Effect.map((answer) => answer?.text),
    ),
    writePairing: (text) =>
      Effect.tryPromise({ try: () => Shell.writePairing({ text }), catch: messageOf }),
    deviceName: Effect.tryPromise(() => Shell.deviceName()).pipe(
      Effect.map(({ name }) => name),
      Effect.orElseSucceed(() => "iPhone"),
    ),
    scan: Effect.tryPromise({ try: () => Shell.scan(), catch: scanProblem }).pipe(
      Effect.map((answer) => answer?.text),
    ),
    links: Stream.callback<string>((links) =>
      Effect.promise(() => Shell.addListener("link", ({ url }) => Queue.offerUnsafe(links, url))),
    ),
    reload: Effect.sync(() => location.reload()),
  },
  importBundle: importInPage,
  store: deviceDb,
});
