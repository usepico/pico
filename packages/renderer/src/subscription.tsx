import { type ComponentType, useContext, useEffect, useReducer, useRef } from "react";
import type { Call } from "@usepico/ui-api";
import type { KeptView } from "./client-store.ts";
import { Contain } from "./contain.tsx";
import { useRenderer } from "./context.ts";
import { ordered, reduce, showing, waiting } from "./rows.ts";
import { Bleed, noBleed } from "./surface.tsx";
import { Placeholder } from "./text.tsx";
import { type TreeProps, useBoxless, useKeyOrder } from "./scroll.tsx";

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
  const { client, store } = useRenderer();
  const bleed = useContext(Bleed);
  const [state, send] = useReducer(reduce, waiting);
  const kept = useRef<KeptView | undefined>(undefined);
  const key = JSON.stringify(call);
  useEffect(() => {
    send({ _tag: "Start" });
    const view = store.view(call);
    kept.current = view;
    let live = true;
    void view.rows.then((rows) => {
      if (live && rows !== undefined) send({ _tag: "Kept", rows });
    });
    const stop = client.subscribe(call, {
      item: (value) => send({ _tag: "Item", value }),
      end: (problem) => send({ _tag: "End", problem }),
      restart: () => send({ _tag: "Restart" }),
    });
    return () => {
      live = false;
      stop();
      view.release();
    };
  }, [client, store, key]);
  // Rows from before this stream may be older than what another subscription to the view kept.
  useEffect(() => {
    if (state._tag === "Shown") kept.current?.keep(state.rows);
  }, [state]);
  const view = showing(state);
  const rows = view._tag === "Shown" ? ordered(view.rows) : [];
  useKeyOrder(
    rows.map((row) => row.tree),
    rows.map((row) => row.key),
  );
  useBoxless(onLayout, view._tag === "Waiting" || (view._tag === "Shown" && view.rows.size !== 1));
  switch (view._tag) {
    case "Waiting":
      return null;
    case "Failed":
      return (
        <Placeholder text={`Cannot show ${call.action}: ${view.problem}`} onLayout={onLayout} />
      );
    case "Shown": {
      const measured = view.rows.size === 1 ? onLayout : undefined;
      return (
        <Contain what={call.action} reset={view.rows}>
          <Bleed.Provider value={view.rows.size > 1 ? noBleed : bleed}>
            {rows.map((row) => (
              <Tree key={row.key} tree={row.tree} onLayout={measured} />
            ))}
          </Bleed.Provider>
        </Contain>
      );
    }
  }
};
