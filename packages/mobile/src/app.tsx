import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import {
  Banner,
  Bleed,
  type Client,
  clientStore,
  type Insets,
  Notice,
  Roots,
  type SqlDriver,
  Surface,
} from "@usepico/renderer";
import type { Endpoint } from "@usepico/server/protocol";
import type { Call } from "@usepico/ui-api";
import { rendererClient } from "./client.ts";
import { open, type OpenSocket } from "./connect.ts";
import { connectLink, readLink } from "./link.ts";
import { type Keychain, storedEndpoint, storeEndpoint } from "./stored.ts";
import { localSvg, type PhoneSvg } from "./svg.tsx";

// What the app needs of the phone, so tests can stand in for it.
export interface Platform {
  readonly keychain: Keychain;
  readonly initialUrl: () => Promise<string | null>;
  readonly onUrl: (hear: (url: string) => void) => () => void;
  readonly sha256: (text: string) => Promise<string>;
  readonly openSocket: OpenSocket;
  readonly sql: SqlDriver;
  readonly svg: PhoneSvg;
}

export const notConnected = `Not connected to pico. To connect, open ${connectLink} with the port and token in data/@usepico/server/server.json under the home of a running pico.`;

const refusedLink = (problem: string) => `Refused the link: ${problem}`;

const unsaved = (problem: string) =>
  `Cannot save the endpoint to the keychain, so the next launch needs the link again: ${problem}`;

const unreadStore = (problem: string) =>
  `Cannot read the stored endpoint from the keychain: ${problem}`;

const unreadLink = (problem: unknown) =>
  `Cannot read the link the app opened with: ${problem instanceof Error ? problem.message : String(problem)}`;

type Shown =
  | { readonly _tag: "Starting" }
  | { readonly _tag: "NotConnected" }
  | { readonly _tag: "Connecting" }
  | { readonly _tag: "Unreachable"; readonly problem: string }
  | {
      readonly _tag: "Connected";
      readonly roots: ReadonlyArray<Call>;
      readonly client: Client;
      readonly lost: string | undefined;
    };

// The app: the UI root of the pico/server a link or the stored endpoint names, or why there is
// none. A lost connection leaves what it last showed in place under a banner.
export const App = ({
  platform,
  insets,
}: {
  readonly platform: Platform;
  readonly insets: Insets;
}) => {
  const [shown, setShown] = useState<Shown>({ _tag: "Starting" });
  // Each endpoint a link names is a new object, so it connects anew even to the endpoint it shows.
  const [target, setTarget] = useState<Endpoint | undefined>(undefined);
  // What went wrong with the links and the keychain, shown above the rest.
  const [notes, setNotes] = useState<ReadonlyArray<string>>([]);
  const Svg = useMemo(() => localSvg(platform.svg), [platform.svg]);
  const store = useMemo(() => clientStore(platform.sql), [platform.sql]);

  useEffect(() => {
    let live = true;
    // A later link outranks the one the app opened with, even when that one arrives last.
    let followed = false;
    // A link that names no endpoint changes nothing but the banner. A later link's notes replace
    // the earlier ones; the link the app opened with keeps what later links noted.
    const follow = (url: string, later: boolean) => {
      const link = readLink(url);
      const note = (added: ReadonlyArray<string>) =>
        setNotes((shown) => (later ? added : [...shown, ...added]));
      if (link._tag === "Refused") {
        note([refusedLink(link.problem)]);
        return false;
      }
      followed = true;
      const saved = storeEndpoint(platform.keychain, link.endpoint);
      note(Result.isFailure(saved) ? [unsaved(saved.failure)] : []);
      setTarget(link.endpoint);
      return true;
    };
    const stop = platform.onUrl((url) => follow(url, true));
    const launch = (url: string | null, problems: ReadonlyArray<string>) => {
      if (!live || followed || (url !== null && follow(url, false))) return;
      const stored = storedEndpoint(platform.keychain);
      const unread = Result.isFailure(stored) ? [unreadStore(stored.failure)] : [];
      setNotes((shown) => [...shown, ...problems, ...unread]);
      const endpoint = Result.getOrUndefined(stored);
      if (endpoint === undefined) setShown({ _tag: "NotConnected" });
      else setTarget(endpoint);
    };
    void platform.initialUrl().then(
      (url) => launch(url, []),
      (error: unknown) => launch(null, [unreadLink(error)]),
    );
    return () => {
      live = false;
      stop();
    };
  }, [platform]);

  useEffect(() => {
    if (target === undefined) return;
    setShown({ _tag: "Connecting" });
    // A connection a new target replaces says it is lost while it closes, before the new one opens.
    const lost = (problem: string) =>
      setShown((current) =>
        current._tag === "Connected" && current.lost === undefined
          ? { ...current, lost: problem }
          : current,
      );
    const fiber = Effect.runFork(
      Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* open(target, lost, platform.openSocket);
          if (opened._tag === "Unreachable") return setShown(opened);
          const { client } = opened;
          setShown({
            _tag: "Connected",
            roots: client.roots,
            client: rendererClient(client, lost, platform.sha256),
            lost: undefined,
          });
          return yield* Effect.never;
        }),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => setShown({ _tag: "Unreachable", problem: Cause.pretty(cause) })),
        ),
      ),
    );
    return () => {
      Effect.runFork(Fiber.interrupt(fiber));
    };
  }, [target, platform]);

  const lost = shown._tag === "Connected" ? shown.lost : undefined;
  const banner = notes.length > 0 || lost !== undefined;
  return (
    <View style={{ flex: 1 }}>
      <Surface>
        <View
          style={{
            flex: 1,
            paddingTop: insets.top,
            paddingRight: insets.right,
            paddingBottom: insets.bottom,
            paddingLeft: insets.left,
          }}
        >
          {notes.map((note) => (
            <Banner key={note} text={note} />
          ))}
          {lost === undefined ? null : <Banner text={lost} />}
          {/* Under a banner, the top strip keeps the shell's background, which the banner shares. */}
          <Bleed.Provider value={banner ? { ...insets, top: 0 } : insets}>
            {shown._tag === "NotConnected" ? (
              <Notice text={notConnected} />
            ) : shown._tag === "Unreachable" ? (
              <Notice text={shown.problem} />
            ) : shown._tag === "Connected" ? (
              <Roots roots={shown.roots} client={shown.client} store={store} Svg={Svg} />
            ) : null}
          </Bleed.Provider>
        </View>
      </Surface>
    </View>
  );
};
