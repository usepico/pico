import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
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
  connected,
  type Down,
  type InFront,
  type Shown,
  useConnection,
} from "@usepico/renderer";
import type { Endpoint } from "@usepico/server/protocol";
import { open, type OpenSocket } from "./connect.ts";
import { connectLink, readLink } from "./link.ts";
import { type Keychain, storedEndpoint, storeEndpoint } from "./stored.ts";

// What the app needs of the phone, so tests can stand in for it.
export interface Platform {
  readonly keychain: Keychain;
  readonly initialUrl: () => Promise<string | null>;
  readonly onUrl: (hear: (url: string) => void) => () => void;
  readonly openSocket: OpenSocket;
  readonly foreground: InFront;
}

// The edges of the screen that the phone's own bars and notch cover.
export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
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
export const needsNewLink = (down: Down<Failure>) =>
  down.failure.tokenRefused || Duration.isGreaterThanOrEqualTo(down.downFor, staleAfter);

const unreachable = (problem: string, tokenRefused = false): Attempted<Failure> => ({
  _tag: "Unreachable",
  failure: { problem, tokenRefused },
});

const attemptOn = (endpoint: Endpoint, openSocket: OpenSocket): Attempt<Failure> =>
  Effect.gen(function* () {
    const lost = yield* Deferred.make<Failure>();
    const hear = (problem: string) =>
      void Deferred.doneUnsafe(lost, Exit.succeed({ problem, tokenRefused: false }));
    const opened = yield* open(endpoint, hear, openSocket);
    if (opened._tag === "Unreachable") return unreachable(opened.problem, opened.tokenRefused);
    const attempted: Attempted<Failure> = { _tag: "Connected", lost: Deferred.await(lost) };
    return attempted;
  }).pipe(Effect.catchCause((cause) => Effect.succeed(unreachable(Cause.pretty(cause)))));

const said = (shown: Shown<Failure>): ReadonlyArray<string> => {
  switch (shown._tag) {
    case "Starting":
      return [];
    case "Connected":
      return [connected];
    case "Down": {
      const { down } = shown;
      const attempting = (down.lost ? attemptingToReconnect : attemptingToConnect)(
        down.failure.problem,
      );
      return needsNewLink(down) ? [attempting, newLinkMayBeNeeded] : [attempting];
    }
  }
};

const Lines = ({ texts }: { readonly texts: ReadonlyArray<string> }) =>
  texts.map((text) => (
    <Text key={text} style={{ textAlign: "center", marginVertical: 6 }}>
      {text}
    </Text>
  ));

// Whether the pico/server at one endpoint is connected, connected again each time the connection
// is lost, or why it is not.
const Linked = ({
  endpoint,
  platform,
}: {
  readonly endpoint: Endpoint;
  readonly platform: Platform;
}) => {
  const attempt = useMemo(() => attemptOn(endpoint, platform.openSocket), [endpoint, platform]);
  return <Lines texts={said(useConnection(attempt, platform.foreground))} />;
};

type Target =
  | { readonly _tag: "Starting" }
  | { readonly _tag: "None" }
  | { readonly _tag: "Endpoint"; readonly endpoint: Endpoint };

// The app: whether it is connected to the pico/server a link or the stored endpoint names, or why
// not.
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

  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: insets.top + 24,
        paddingRight: insets.right + 24,
        paddingBottom: insets.bottom + 24,
        paddingLeft: insets.left + 24,
      }}
    >
      <Lines texts={notes} />
      {target._tag === "Endpoint" ? (
        <Linked endpoint={target.endpoint} platform={platform} />
      ) : target._tag === "None" ? (
        <Lines texts={[notConnected]} />
      ) : null}
    </View>
  );
};
