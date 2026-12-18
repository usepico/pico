import { type ComponentType, useContext, useEffect, useReducer } from "react";
import type { Call } from "@usepico/ui-api";
import { Contain } from "./contain.tsx";
import { useRenderer } from "./context.ts";
import { ordered, reduce, showing, waiting } from "./rows.ts";
import { Bleed, noBleed } from "./surface.tsx";
import { Placeholder } from "./text.tsx";
import { type TreeProps, useBoxless } from "./scroll.tsx";

// One subscription to a view, open while this element is mounted. Its parent keys it by the call,
// so another call mounts a new subscription.
export const Subscription = ({
  call,
  Tree,
  onLayout,
}: {
  readonly call: Call;
  readonly Tree: ComponentType<TreeProps>;
  readonly onLayout?: TreeProps["onLayout"];
}) => {
  const { client } = useRenderer();
  const bleed = useContext(Bleed);
  const [state, send] = useReducer(reduce, waiting);
  const key = JSON.stringify(call);
  useEffect(() => {
    send({ _tag: "Start" });
    return client.subscribe(call, {
      item: (value) => send({ _tag: "Item", value }),
      end: (problem) => send({ _tag: "End", problem }),
      restart: () => send({ _tag: "Restart" }),
    });
  }, [client, key]);
  const view = showing(state);
  useBoxless(onLayout, view._tag === "Waiting" || (view._tag === "Shown" && view.rows.size !== 1));
  switch (view._tag) {
    case "Waiting":
      return null;
    case "Failed":
      return (
        <Placeholder text={`Cannot show ${call.action}: ${view.problem}`} onLayout={onLayout} />
      );
    case "Shown": {
      // A row of a view that draws no box still moves what comes after it.
      const measured =
        view.rows.size === 1 || onLayout === undefined ? onLayout : () => onLayout(undefined);
      return (
        <Contain what={call.action} reset={view.rows}>
          <Bleed.Provider value={view.rows.size > 1 ? noBleed : bleed}>
            {ordered(view.rows).map((row) => (
              <Tree key={row.key} tree={row.tree} onLayout={measured} />
            ))}
          </Bleed.Provider>
        </Contain>
      );
    }
  }
};
