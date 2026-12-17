import { type ReactNode, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import {
  type Attempt,
  type Attempted,
  attemptingToConnect,
  attemptingToReconnect,
  Banner,
  Bleed,
  type ClientStore,
  clientStore,
  type Down,
  type Insets,
  Notice,
  Roots,
  type SqlDriver,
  Surface,
  useConnection,
} from "@usepico/renderer";
import type { Endpoint } from "@usepico/server/protocol";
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
  // Whether the app is in front, and each change of it.
  readonly foreground: {
    readonly active: () => boolean;
    readonly onChange: (hear: (active: boolean) => void) => () => void;
  };
}

const howToConnect = `open ${connectLink} with the port and token in data/@usepico/server/server.json under the home of a running pico`;

export const notConnected = `Not connected to pico. To connect, ${howToConnect}.`;

export const newLinkMayBeNeeded = `A new connect link may be needed if pico now runs on another port or with another token. To connect, ${howToConnect}.`;

// How long the stored endpoint may stay out of reach before the app says a new link may be needed:
// longer than pico takes to restart on the same port.
const staleAfter = Duration.seconds(15);

const refusedLink = (problem: string) => `Refused the link: ${problem}`;

const unsaved = (problem: string) =>
  `Cannot save the endpoint to the keychain, so the next launch needs the link again: ${problem}`;

const unreadStore = (problem: string) =>
  `Cannot read the stored endpoint from the keychain: ${problem}`;

const unreadLink = (problem: unknown) =>
  `Cannot read the link the app opened with: ${problem instanceof Error ? problem.message : String(problem)}`;

// Why an attempt found no pico/server, and whether a process on the port refused the token.
export interface Failure {
  readonly problem: string;
  readonly tokenRefused: boolean;
}

// Whether the stored endpoint may be stale: a process on its port refused the token, or it has been
// out of reach for longer than a restart on the same port takes.
export const needsNewLink = (down: Down<Failure> | undefined) =>
  down !== undefined &&
  (down.failure.tokenRefused || Duration.isGreaterThanOrEqualTo(down.downFor, staleAfter));

const unreachable = (problem: string, tokenRefused = false): Attempted<Failure> => ({
  _tag: "Unreachable",
  failure: { problem, tokenRefused },
});

const attemptOn = (
  endpoint: Endpoint,
  openSocket: OpenSocket,
  sha256: Platform["sha256"],
): Attempt<Failure> =>
  Effect.gen(function* () {
    const lost = yield* Deferred.make<Failure>();
    const hear = (problem: string) =>
      void Deferred.doneUnsafe(lost, Exit.succeed({ problem, tokenRefused: false }));
    const opened = yield* open(endpoint, hear, openSocket);
    if (opened._tag === "Unreachable") return unreachable(opened.problem, opened.tokenRefused);
    const attempted: Attempted<Failure> = {
      _tag: "Connected",
      roots: opened.client.roots,
      client: rendererClient(opened.client, hear, sha256),
      lost: Deferred.await(lost),
    };
    return attempted;
  }).pipe(Effect.catchCause((cause) => Effect.succeed(unreachable(Cause.pretty(cause)))));

// What sits under the banners: under one, the top strip keeps the shell's background, which the
// banner shares.
const Below = ({
  banner,
  insets,
  children,
}: {
  readonly banner: boolean;
  readonly insets: Insets;
  readonly children: ReactNode;
}) => <Bleed.Provider value={banner ? { ...insets, top: 0 } : insets}>{children}</Bleed.Provider>;

// The UI of the pico/server at one endpoint, connected again each time the connection is lost.
// What it last showed stays under a banner while it is down.
const Linked = ({
  endpoint,
  platform,
  active,
  store,
  insets,
  noted,
}: {
  readonly endpoint: Endpoint;
  readonly platform: Platform;
  readonly active: boolean;
  readonly store: ClientStore;
  readonly insets: Insets;
  readonly noted: boolean;
}) => {
  const Svg = useMemo(() => localSvg(platform.svg), [platform.svg]);
  const attempt = useMemo(
    () => attemptOn(endpoint, platform.openSocket, platform.sha256),
    [endpoint, platform],
  );
  const { client, shown } = useConnection(attempt, platform.sha256, active);
  const { roots, down } = shown;
  const stale = needsNewLink(down);
  const lost = roots !== undefined && down !== undefined;
  return (
    <>
      {lost ? <Banner text={attemptingToReconnect(down.failure.problem)} /> : null}
      {stale ? <Banner text={newLinkMayBeNeeded} /> : null}
      <Below banner={noted || lost || stale} insets={insets}>
        {roots !== undefined ? (
          <Roots roots={roots} client={client} store={store} Svg={Svg} />
        ) : down !== undefined ? (
          <Notice text={attemptingToConnect(down.failure.problem)} />
        ) : null}
      </Below>
    </>
  );
};

type Target =
  | { readonly _tag: "Starting" }
  | { readonly _tag: "None" }
  | { readonly _tag: "Endpoint"; readonly endpoint: Endpoint };

// The app: the UI root of the pico/server a link or the stored endpoint names, or why there is
// none.
export const App = ({
  platform,
  insets,
}: {
  readonly platform: Platform;
  readonly insets: Insets;
}) => {
  // Each link sets a new target, so it connects anew even to the endpoint it shows.
  const [target, setTarget] = useState<Target>({ _tag: "Starting" });
  // What went wrong with the links and the keychain, shown above the rest.
  const [notes, setNotes] = useState<ReadonlyArray<string>>([]);
  const [active, setActive] = useState(() => platform.foreground.active());
  const store = useMemo(() => clientStore(platform.sql), [platform.sql]);

  useEffect(() => {
    setActive(platform.foreground.active());
    return platform.foreground.onChange(setActive);
  }, [platform]);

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
      setTarget({ _tag: "Endpoint", endpoint: link.endpoint });
      return true;
    };
    const stop = platform.onUrl((url) => follow(url, true));
    const launch = (url: string | null, problems: ReadonlyArray<string>) => {
      if (!live || followed || (url !== null && follow(url, false))) return;
      const stored = storedEndpoint(platform.keychain);
      const unread = Result.isFailure(stored) ? [unreadStore(stored.failure)] : [];
      setNotes((shown) => [...shown, ...problems, ...unread]);
      const endpoint = Result.getOrUndefined(stored);
      setTarget(endpoint === undefined ? { _tag: "None" } : { _tag: "Endpoint", endpoint });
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

  const noted = notes.length > 0;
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
          {target._tag === "Endpoint" ? (
            <Linked
              endpoint={target.endpoint}
              platform={platform}
              active={active}
              store={store}
              insets={insets}
              noted={noted}
            />
          ) : (
            <Below banner={noted} insets={insets}>
              {target._tag === "None" ? <Notice text={notConnected} /> : null}
            </Below>
          )}
        </View>
      </Surface>
    </View>
  );
};
