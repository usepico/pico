import { registerPlugin } from "@capacitor/core";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { PhonePage } from "@usepico/page-build/phone-page";
import { PageStatus, type Pages } from "./service/pages.ts";
import type { Shell } from "./service/which-pico.ts";

// A call.resolve() without data answers undefined.
type Text = { readonly text: string } | undefined;

// ios/App/App/ShellPlugin.swift.
const Native = registerPlugin<{
  readonly readHome: () => Promise<Text>;
  readonly readPairing: () => Promise<Text>;
  readonly writePairing: (value: { readonly text: string }) => Promise<void>;
  readonly deviceName: () => Promise<{ readonly name: string }>;
  readonly scan: () => Promise<Text>;
  readonly pageStatus: () => Promise<{ readonly text: string }>;
  readonly beginPage: (value: { readonly manifest: string }) => Promise<{
    readonly missing: ReadonlyArray<string>;
  }>;
  readonly putPageFile: (value: {
    readonly id: string;
    readonly path: string;
    readonly base64: string;
  }) => Promise<void>;
  readonly finishPage: (value: { readonly id: string }) => Promise<{ readonly whole: boolean }>;
  readonly pendingLink: () => Promise<{ readonly url?: string } | undefined>;
  readonly pageOffered: (value: { readonly id: string }) => Promise<void>;
  readonly usePage: (value: { readonly id: string }) => Promise<void>;
  readonly pageStarted: () => Promise<void>;
  readonly pageFailed: (value: { readonly reason: string }) => Promise<void>;
  readonly showInstalledPage: () => Promise<void>;
  readonly showStoredPage: () => Promise<void>;
  readonly addListener: {
    (event: "link", listener: (link: { readonly url: string }) => void): Promise<unknown>;
    (event: "leaving", listener: () => void): Promise<unknown>;
  };
}>("Shell");

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const scanProblem = (error: unknown) => {
  const code = Predicate.hasProperty(error, "code") ? error.code : undefined;
  if (code === "noCamera") return "This device has no camera. Paste the link instead.";
  if (code === "denied")
    return "pico may not use the camera. Allow it for pico in the Settings app, or paste the link instead.";
  return `The camera did not start: ${messageOf(error)}. Paste the link instead.`;
};

const call = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: messageOf });

const pages: Pages = {
  status: call(() => Native.pageStatus()).pipe(
    Effect.flatMap(({ text }) => Schema.decodeEffect(Schema.fromJsonString(PageStatus))(text)),
    Effect.mapError(messageOf),
  ),
  begin: (page) =>
    Effect.flatMap(Schema.encodeEffect(Schema.fromJsonString(PhonePage))(page), (manifest) =>
      call(() => Native.beginPage({ manifest })),
    ).pipe(
      Effect.map(({ missing }) => missing),
      Effect.mapError(messageOf),
    ),
  put: (id, path, base64) => call(() => Native.putPageFile({ id, path, base64 })),
  finish: (id) => call(() => Native.finishPage({ id })).pipe(Effect.map(({ whole }) => whole)),
  offered: (id) => call(() => Native.pageOffered({ id })),
  use: (id) => call(() => Native.usePage({ id })),
  started: call(() => Native.pageStarted()),
  failed: (reason) => Effect.ignore(call(() => Native.pageFailed({ reason }))),
  showInstalled: call(() => Native.showInstalledPage()),
  showStored: call(() => Native.showStoredPage()),
};

export const nativeShell: Shell = {
  readHomeFile: call(() => Native.readHome()).pipe(
    Effect.map((answer) => answer?.text),
    Effect.mapError((problem) => `the home file could not be read: ${problem}`),
  ),
  readPairing: call(() => Native.readPairing()).pipe(Effect.map((answer) => answer?.text)),
  writePairing: (text) => call(() => Native.writePairing({ text })),
  deviceName: Effect.tryPromise(() => Native.deviceName()).pipe(
    Effect.map(({ name }) => name),
    Effect.orElseSucceed(() => "iPhone"),
  ),
  scan: Effect.tryPromise({ try: () => Native.scan(), catch: scanProblem }).pipe(
    Effect.map((answer) => answer?.text),
  ),
  // The link that opened the app while a page of pico's was in front waits in the app for this page.
  links: Stream.merge(
    Stream.fromEffect(
      Effect.tryPromise(() => Native.pendingLink()).pipe(Effect.orElseSucceed(() => undefined)),
    ).pipe(
      Stream.flatMap((answer) =>
        answer?.url === undefined ? Stream.empty : Stream.make(answer.url),
      ),
    ),
    Stream.callback<string>((links) =>
      Effect.promise(() => Native.addListener("link", ({ url }) => Queue.offerUnsafe(links, url))),
    ),
  ),
  leaving: Stream.callback<void>((leaving) =>
    Effect.promise(() =>
      Native.addListener("leaving", () => Queue.offerUnsafe(leaving, undefined)),
    ),
  ),
  // After a pairing, or a read of the pairing that failed before, the app shows the page of the pico it is for: the
  // stored one while it has one, else its own page again.
  reload: pages.showStored.pipe(Effect.catch(() => Effect.sync(() => location.reload()))),
  pages,
};
