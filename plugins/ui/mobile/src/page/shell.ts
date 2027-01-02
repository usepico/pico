import { registerPlugin } from "@capacitor/core";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ShellPage } from "@usepico/page-build/shell-page";
import { PageStatus, type Pages } from "./service/pages.ts";
import type { Shell } from "./service/which-pico.ts";

// A call.resolve() without data answers undefined.
type Text = { readonly text: string } | undefined;

// ios/App/App/ShellPlugin.swift.
const Native = registerPlugin<{
  readonly readHome: () => Promise<Text>;
  readonly readPairing: () => Promise<Text>;
  readonly writePairing: (value: { readonly text: string }) => Promise<void>;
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
  readonly pageOffered: (value: { readonly id: string }) => Promise<void>;
  readonly usePage: (value: { readonly id: string }) => Promise<void>;
  readonly pageStarted: () => Promise<void>;
  readonly pageFailed: (value: { readonly reason: string }) => Promise<void>;
  readonly atRoot: (value: { readonly root: boolean }) => Promise<{ readonly bar: boolean }>;
  readonly showInstalledPage: (value: { readonly pressed: boolean }) => Promise<void>;
  readonly takeSession: () => Promise<{ readonly session: string } | undefined>;
  readonly addListener: {
    (event: "leaving", listener: () => void): Promise<unknown>;
    (
      event: "host",
      listener: (self: {
        readonly name: string;
        readonly hostId: string;
        readonly othersNeedYou?: number;
      }) => void,
    ): Promise<unknown>;
    (event: "openSession", listener: () => void): Promise<unknown>;
  };
}>("Shell");

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const call = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: messageOf });

const pages: Pages = {
  status: call(() => Native.pageStatus()).pipe(
    Effect.flatMap(({ text }) => Schema.decodeEffect(Schema.fromJsonString(PageStatus))(text)),
    Effect.mapError(messageOf),
  ),
  begin: (page) =>
    Effect.flatMap(Schema.encodeEffect(Schema.fromJsonString(ShellPage))(page), (manifest) =>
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
  atRoot: (root) => call(() => Native.atRoot({ root })).pipe(Effect.map(({ bar }) => bar)),
  showInstalled: (pressed) => call(() => Native.showInstalledPage({ pressed })),
};

export const nativeShell: Shell = {
  readHomeFile: call(() => Native.readHome()).pipe(
    Effect.map((answer) => answer?.text),
    Effect.mapError((problem) => `the home file could not be read: ${problem}`),
  ),
  readPairing: call(() => Native.readPairing()).pipe(Effect.map((answer) => answer?.text)),
  writePairing: (text) => call(() => Native.writePairing({ text })),
  leaving: Stream.callback<void>((leaving) =>
    Effect.promise(() =>
      Native.addListener("leaving", () => Queue.offerUnsafe(leaving, undefined)),
    ),
  ),
  host: Stream.callback<{
    readonly name: string;
    readonly hostId: string;
    readonly othersNeedYou?: number;
  }>((hosts) =>
    Effect.promise(() => Native.addListener("host", (self) => Queue.offerUnsafe(hosts, self))),
  ),
  openSession: Stream.callback<string>((sessions) => {
    const take = () =>
      Native.takeSession()
        .then((taken) => {
          if (taken !== undefined) Queue.offerUnsafe(sessions, taken.session);
        })
        .catch(() => undefined);
    return Effect.promise(() => Native.addListener("openSession", take)).pipe(
      Effect.andThen(Effect.promise(take)),
    );
  }),
  pages,
};
