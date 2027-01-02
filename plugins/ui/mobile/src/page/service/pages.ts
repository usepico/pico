import * as Schema from "effect/Schema";
import type * as Effect from "effect/Effect";
import type { ShellPage } from "@usepico/page-build/shell-page";

export const PageStatus = Schema.Struct({
  // The page the web view shows, or null for the page the app came with.
  shown: Schema.NullOr(Schema.String),
  // The page that is whole on the phone and waits for its moment to replace the shown one.
  ready: Schema.NullOr(Schema.String),
  // The latest page that was tried and not kept, with why, until another page is shown.
  refused: Schema.NullOr(Schema.Struct({ id: Schema.String, reason: Schema.String })),
});
export type PageStatus = typeof PageStatus.Type;

// What ios/App/App/PageStore.swift does for the page of one host: it keeps the pages the phone fetched from that
// host, decides which one the web view loads, and gives a page that does not start up. A failure is a text a person can read.
export interface Pages {
  readonly status: Effect.Effect<PageStatus, string>;
  // Starts or resumes keeping page, and answers the paths of its files that the app does not hold yet.
  readonly begin: (page: ShellPage) => Effect.Effect<ReadonlyArray<string>, string>;
  // Keeps a file of the page begin started, given as base64, once its size and sha256 are the listed ones.
  readonly put: (id: string, path: string, base64: string) => Effect.Effect<void, string>;
  // Makes the page whole and ready, once every file of it is kept. Answers false while another page is on trial,
  // and the page is made whole when that has ended: ask again.
  readonly finish: (id: string) => Effect.Effect<boolean, string>;
  // Tells the app which page pico runs with, so that a refusal of another page ends.
  readonly offered: (id: string) => Effect.Effect<void, string>;
  // Makes the web view load the ready page, as a trial until the page says that it started.
  readonly use: (id: string) => Effect.Effect<void, string>;
  readonly started: Effect.Effect<void, string>;
  readonly failed: (reason: string) => Effect.Effect<void>;
  // Tells the app that this page wrote what it keeps and has a request. With pressed, the app's own page, which has the
  // hosts and pairs, opens over this page at once. Without it, the call answers an event of leaving, and opens nothing.
  // Says whether this page is at the bottom of its stack, where the app's bar shows under it. The answer is whether the app has
  // a bar for this host. An app from before the bar fails the call, and the page keeps its own Hosts button.
  readonly atRoot: (root: boolean) => Effect.Effect<boolean, string>;
  readonly showInstalled: (pressed: boolean) => Effect.Effect<void, string>;
}
