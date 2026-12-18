import { useMemo } from "react";
import { View } from "react-native";
import {
  alwaysInFront,
  attemptingToConnect,
  attemptingToReconnect,
  Banner,
  clientStore,
  Notice,
  Roots,
  Surface,
  useConnection,
} from "@usepico/renderer";
import { drag } from "@usepico/renderer/drag";
import type { Bridge } from "../bridge.ts";
import { sha256 } from "./client.ts";
import { attempt } from "./connect.ts";
import { bridgeSql } from "./sql.ts";

// The window: the UI root pico/server's Initialize names, or why there is none. While no connection
// is up, what it last showed, in this launch or the last, stays in place under a banner.
export const App = ({ bridge }: { readonly bridge: Bridge }) => {
  const store = useMemo(() => clientStore(bridgeSql(bridge.sql)), [bridge]);
  const connect = useMemo(() => attempt(bridge), [bridge]);
  const { client, shown } = useConnection(connect, sha256, alwaysInFront, store);
  const { roots, down } = shown;
  return (
    <View style={{ flex: 1 }}>
      <Surface>
        {roots === undefined ? (
          down === undefined ? null : (
            <Notice text={attemptingToConnect(down.failure)} />
          )
        ) : (
          <>
            {down === undefined ? null : (
              <Banner
                text={(down.lost ? attemptingToReconnect : attemptingToConnect)(down.failure)}
              />
            )}
            <Roots roots={roots} client={client} store={store} drag={drag} />
          </>
        )}
      </Surface>
    </View>
  );
};
