import { type ComponentType, useEffect, useRef, useState } from "react";
import { type LayoutChangeEvent, View } from "react-native";
import type { Host, Instance, Node } from "@usepico/ui-api";
import { DispatchContext, useRenderer } from "./context.ts";
import { Placeholder } from "./text.tsx";
import { type AnyTree, decodeDeviceTree, type DeviceTreeOf } from "./tree.ts";

type DeviceNode = Extract<Node, { readonly t: "Device" }>;

type State =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Running"; readonly tree: DeviceTreeOf | undefined }
  | { readonly _tag: "Failed"; readonly problem: string };

const problemOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Device code bundles its own effect, and copies of effect share one global current-fiber slot, so
// the renderer never calls into device code from inside another call into device code: every call
// after the first waits for the current task to finish.
const later = (work: () => void) => queueMicrotask(work);

export const DeviceView = ({
  node,
  Tree,
}: {
  readonly node: DeviceNode;
  readonly Tree: ComponentType<{ readonly tree: AnyTree }>;
}) => {
  const { client, modules } = useRenderer();
  const [state, setState] = useState<State>({ _tag: "Loading" });
  const instance = useRef<Instance | undefined>(undefined);
  const mountedProps = useRef<string | undefined>(undefined);
  const size = useRef<{ readonly width: number; readonly height: number } | undefined>(undefined);
  const live = useRef(true);
  const props = useRef(node.p.props);
  props.current = node.p.props;
  const propsKey = JSON.stringify(node.p.props);

  const fail = (error: unknown) => {
    if (!live.current) return;
    live.current = false;
    const failed = instance.current;
    instance.current = undefined;
    setState({ _tag: "Failed", problem: problemOf(error) });
    if (failed !== undefined) later(() => failed.dispose());
  };

  const into = (work: (running: Instance) => void) =>
    later(() => {
      const running = instance.current;
      if (running === undefined || !live.current) return;
      try {
        work(running);
      } catch (error) {
        fail(error);
      }
    });

  useEffect(() => {
    live.current = true;
    const host: Host = {
      render: (tree) => {
        if (live.current) setState({ _tag: "Running", tree: decodeDeviceTree(tree) });
      },
      call: (id, call) => {
        client.call(call).then((outcome) => into((running) => running.result(id, outcome)), fail);
      },
    };
    modules.component(node.p.module, node.p.export).then((component) => {
      if (!live.current) return;
      try {
        mountedProps.current = JSON.stringify(props.current);
        instance.current = component(props.current, host);
      } catch (error) {
        fail(`it threw "${problemOf(error)}"`);
        return;
      }
      setState((current) =>
        current._tag === "Loading" ? { _tag: "Running", tree: undefined } : current,
      );
      if (size.current !== undefined) {
        const measured = size.current;
        into((running) => running.resize(measured));
      }
    }, fail);
    return () => {
      live.current = false;
      const mounted = instance.current;
      instance.current = undefined;
      if (mounted !== undefined) later(() => mounted.dispose());
    };
  }, [client, modules]);

  useEffect(() => {
    if (instance.current === undefined || mountedProps.current === propsKey) return;
    mountedProps.current = propsKey;
    const next = props.current;
    into((running) => running.update(next));
  }, [propsKey]);

  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => {
    const { width, height } = nativeEvent.layout;
    size.current = { width, height };
    into((running) => running.resize({ width, height }));
  };

  const dispatch = (event: string, value?: string | boolean) =>
    into((running) => running.dispatch(event, value));

  return (
    // A running component fills the space its parent gives it, as pico/ui's Tabs expects; a
    // placeholder takes only its own height, so a failed Device leaves its siblings their space.
    <View style={{ flexGrow: state._tag === "Running" ? 1 : 0 }} onLayout={onLayout}>
      {state._tag === "Failed" ? (
        <Placeholder text={`Cannot show ${node.p.export}: ${state.problem}`} />
      ) : state._tag === "Running" && state.tree !== undefined ? (
        <DispatchContext.Provider value={dispatch}>
          <Tree tree={state.tree} />
        </DispatchContext.Provider>
      ) : null}
    </View>
  );
};
