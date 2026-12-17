import { type ComponentType, useEffect, useState } from "react";
import { View } from "react-native";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import {
  Banner,
  Bleed,
  type Client,
  type Insets,
  Notice,
  Roots,
  Surface,
  type SvgProps,
} from "@usepico/renderer";
import type { Endpoint } from "@usepico/server/protocol";
import type { Call } from "@usepico/ui-api";
import { rendererClient } from "./client.ts";
import { open } from "./connect.ts";
import { connectLink, readLink } from "./link.ts";
import { type Keychain, storedEndpoint, storeEndpoint } from "./stored.ts";

// What the app needs of the phone, so tests can stand in for it.
export interface Platform {
  readonly keychain: Keychain;
  readonly initialUrl: () => Promise<string | null>;
  readonly onUrl: (hear: (url: string) => void) => () => void;
  readonly sha256: (text: string) => Promise<string>;
  readonly Svg: ComponentType<SvgProps>;
}

export const notConnected = `Not connected to pico. To connect, open ${connectLink} with the port and token in data/@usepico/server/server.json under the home of a running pico.`;

const refusedLink = (problem: string) => `Refused the link: ${problem}`;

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
  const [refusal, setRefusal] = useState<string | undefined>(undefined);

  useEffect(() => {
    let live = true;
    // A link that names no endpoint changes nothing but the banner.
    const follow = (url: string) => {
      const link = readLink(url);
      if (link._tag === "Refused") {
        setRefusal(link.problem);
        return false;
      }
      storeEndpoint(platform.keychain, link.endpoint);
      setRefusal(undefined);
      setTarget(link.endpoint);
      return true;
    };
    const stop = platform.onUrl(follow);
    void platform.initialUrl().then((url) => {
      if (!live || (url !== null && follow(url))) return;
      const stored = storedEndpoint(platform.keychain);
      if (stored === undefined) setShown({ _tag: "NotConnected" });
      else setTarget(stored);
    });
    return () => {
      live = false;
      stop();
    };
  }, [platform]);

  useEffect(() => {
    if (target === undefined) return;
    let live = true;
    setShown({ _tag: "Connecting" });
    const lost = (problem: string) =>
      setShown((current) =>
        live && current._tag === "Connected" && current.lost === undefined
          ? { ...current, lost: problem }
          : current,
      );
    const fiber = Effect.runFork(
      Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* open(target, lost);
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
      live = false;
      Effect.runFork(Fiber.interrupt(fiber));
    };
  }, [target, platform]);

  const lost = shown._tag === "Connected" ? shown.lost : undefined;
  const banner = refusal !== undefined || lost !== undefined;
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
          {refusal === undefined ? null : <Banner text={refusedLink(refusal)} />}
          {lost === undefined ? null : <Banner text={lost} />}
          {/* Under a banner, the top strip keeps the shell's background, which the banner shares. */}
          <Bleed.Provider value={banner ? { ...insets, top: 0 } : insets}>
            {shown._tag === "NotConnected" ? (
              <Notice text={notConnected} />
            ) : shown._tag === "Unreachable" ? (
              <Notice text={shown.problem} />
            ) : shown._tag === "Connected" ? (
              <Roots roots={shown.roots} client={shown.client} Svg={platform.Svg} />
            ) : null}
          </Bleed.Provider>
        </View>
      </Surface>
    </View>
  );
};
