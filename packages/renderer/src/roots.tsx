import { type ComponentType, useMemo } from "react";
import { View } from "react-native";
import type { Call } from "@usepico/ui-api";
import type { ClientStore } from "./client-store.ts";
import type { Client } from "./context.ts";
import { RendererContext } from "./context.ts";
import { type DragKit, Drags } from "./gestures.ts";
import { makeModules } from "./modules.ts";
import { TreeView } from "./nodes.tsx";
import { Subscription } from "./subscription.tsx";
import { Notice } from "./notice.tsx";
import { SvgImage, type SvgProps } from "./svg.tsx";

export const noRoots =
  "No UI plugin answered: pico/server sent no UI roots, so there is nothing to show.";

export const manyRoots = (roots: ReadonlyArray<Call>) =>
  `${roots.length} UI roots answered, so this window shows none of them: ${roots.map((root) => root.action).join(", ")}. Turn off the plugins that add all but one of them.`;

// Renders the UI root Initialize answered. Roots is one row of the shell's window, and fills it.
// store keeps what Device code saves on this device. Svg draws each Svg node, as an image unless the
// shell gives its own. drag draws the drags Device trees ask for, which stay inert without it.
export const Roots = ({
  roots,
  client,
  store,
  Svg = SvgImage,
  drag,
}: {
  readonly roots: ReadonlyArray<Call>;
  readonly client: Client;
  readonly store: ClientStore;
  readonly Svg?: ComponentType<SvgProps>;
  readonly drag?: DragKit | undefined;
}) => {
  const renderer = useMemo(
    () => ({ client, modules: makeModules(client, store), store, Svg }),
    [client, store, Svg],
  );
  const [root] = roots;
  return (
    <RendererContext.Provider value={renderer}>
      <Drags.Provider value={drag}>
        <View style={{ flex: 1 }}>
          {root === undefined ? (
            <Notice text={noRoots} />
          ) : roots.length > 1 ? (
            <Notice text={manyRoots(roots)} />
          ) : (
            <Subscription key={JSON.stringify(root)} call={root} Tree={TreeView} />
          )}
        </View>
      </Drags.Provider>
    </RendererContext.Provider>
  );
};
