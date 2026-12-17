import { useMemo } from "react";
import { View } from "react-native";
import type { Call } from "@usepico/ui-api";
import type { Client } from "./context.ts";
import { RendererContext } from "./context.ts";
import { makeModules } from "./modules.ts";
import { TreeView } from "./nodes.tsx";
import { Subscription } from "./subscription.tsx";
import { Notice } from "./notice.tsx";

export const noRoots =
  "No UI plugin answered: pico/server sent no UI roots, so there is nothing to show.";

export const manyRoots = (roots: ReadonlyArray<Call>) =>
  `${roots.length} UI roots answered, so this window shows none of them: ${roots.map((root) => root.action).join(", ")}. Turn off the plugins that add all but one of them.`;

// Renders the UI root Initialize answered. Roots is one row of the shell's window, and fills it.
export const Roots = ({
  roots,
  client,
}: {
  readonly roots: ReadonlyArray<Call>;
  readonly client: Client;
}) => {
  const renderer = useMemo(() => ({ client, modules: makeModules(client) }), [client]);
  const [root] = roots;
  return (
    <RendererContext.Provider value={renderer}>
      <View style={{ flex: 1 }}>
        {root === undefined ? (
          <Notice text={noRoots} />
        ) : roots.length > 1 ? (
          <Notice text={manyRoots(roots)} />
        ) : (
          <Subscription key={JSON.stringify(root)} call={root} Tree={TreeView} />
        )}
      </View>
    </RendererContext.Provider>
  );
};
