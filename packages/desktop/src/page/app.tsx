import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Banner, type Client, clientStore, Notice, Roots, Surface } from "@usepico/renderer";
import type { Call } from "@usepico/ui-api";
import type { Bridge } from "../bridge.ts";
import { rendererClient } from "./client.ts";
import { open } from "./connect.ts";
import { bridgeSql } from "./sql.ts";

type Shown =
  | { readonly _tag: "Connecting" }
  | { readonly _tag: "Unreachable"; readonly problem: string }
  | {
      readonly _tag: "Connected";
      readonly roots: ReadonlyArray<Call>;
      readonly client: Client;
      readonly lost: string | undefined;
    };

// The window: the UI root pico/server's Initialize names, or why there is none. A lost connection
// leaves what it last showed in place under a banner.
export const App = ({ bridge }: { readonly bridge: Bridge }) => {
  const [shown, setShown] = useState<Shown>({ _tag: "Connecting" });
  const store = useMemo(() => clientStore(bridgeSql(bridge.sql)), [bridge]);
  useEffect(() => {
    const lost = (problem: string) =>
      setShown((current) =>
        current._tag === "Connected" && current.lost === undefined
          ? { ...current, lost: problem }
          : current,
      );
    const fiber = Effect.runFork(
      Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* open(bridge, lost);
          if (opened._tag === "Unreachable") return setShown(opened);
          const { client } = opened;
          setShown({
            _tag: "Connected",
            roots: client.roots,
            client: rendererClient(client, lost),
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
  }, [bridge]);
  return (
    <View style={{ flex: 1 }}>
      <Surface>
        {shown._tag === "Unreachable" ? (
          <Notice text={shown.problem} />
        ) : shown._tag === "Connected" ? (
          <>
            {shown.lost === undefined ? null : <Banner text={shown.lost} />}
            <Roots roots={shown.roots} client={shown.client} store={store} />
          </>
        ) : null}
      </Surface>
    </View>
  );
};
