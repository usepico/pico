import { type ComponentType, useEffect, useReducer } from "react";
import type { Call } from "@usepico/ui-api";
import { Contain } from "./contain.tsx";
import { useRenderer } from "./context.ts";
import { ordered, reduce, waiting } from "./rows.ts";
import { Placeholder } from "./text.tsx";
import type { AnyTree } from "./tree.ts";

// One subscription to a view, open while this element is mounted. Its parent keys it by the call,
// so another call mounts a new subscription.
export const Subscription = ({
  call,
  Tree,
}: {
  readonly call: Call;
  readonly Tree: ComponentType<{ readonly tree: AnyTree }>;
}) => {
  const { client } = useRenderer();
  const [view, send] = useReducer(reduce, waiting);
  const key = JSON.stringify(call);
  useEffect(() => {
    send({ _tag: "Start" });
    return client.subscribe(call, {
      item: (value) => send({ _tag: "Item", value }),
      end: (problem) => send({ _tag: "End", problem }),
    });
  }, [client, key]);
  switch (view._tag) {
    case "Waiting":
      return null;
    case "Failed":
      return <Placeholder text={`Cannot show ${call.action}: ${view.problem}`} />;
    case "Shown":
      return (
        <Contain what={call.action} reset={view.rows}>
          {ordered(view.rows).map((row) => (
            <Tree key={row.key} tree={row.tree} />
          ))}
        </Contain>
      );
  }
};
