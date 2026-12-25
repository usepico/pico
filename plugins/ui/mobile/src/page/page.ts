import { registerPlugin } from "@capacitor/core";
import * as Effect from "effect/Effect";
import { deviceDb, importInPage } from "@usepico/ui-page/browser";
import { launchPhone } from "./phone.ts";

// ios/App/App/ShellPlugin.swift.
const Shell = registerPlugin<{ readonly readHome: () => Promise<{ readonly text?: string }> }>(
  "Shell",
);

launchPhone({
  readHomeFile: Effect.tryPromise({
    try: () => Shell.readHome(),
    catch: (error) => `the home file could not be read: ${String(error)}`,
  }).pipe(Effect.map(({ text }) => text)),
  importBundle: importInPage,
  store: deviceDb,
});
