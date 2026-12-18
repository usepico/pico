import { type ComponentType, useContext, useEffect, useMemo, useRef, useState } from "react";
import { type LayoutChangeEvent, View } from "react-native";
import type * as Schema from "effect/Schema";
import type { Host, Instance, Node, Open } from "@usepico/ui-api";
import type { DeviceKey } from "./client-store.ts";
import { Contain, problemOf, renderFailed } from "./contain.tsx";
import { DispatchContext, OpenContext, type OpenTo, useRenderer } from "./context.ts";
import { Drags, DragTo } from "./gestures.ts";
import { deviceId, refsOf } from "./kept.ts";
import { useKeyOrder } from "./scroll.tsx";
import { Placeholder } from "./text.tsx";
import { type AnyTree, decodeDeviceTree, type DeviceTreeOf } from "./tree.ts";

type DeviceNode = Extract<Node, { readonly t: "Device" }>;

type State =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Running"; readonly tree: DeviceTreeOf | undefined }
  | { readonly _tag: "Failed"; readonly problem: string };

const loading: State = { _tag: "Loading" };

// One run of the Device's effect: the instance it mounted, while the effect has not been cleaned
// up and nothing failed.
interface Lifetime {
  live: boolean;
  instance: Instance | undefined;
  mountedProps: string | undefined;
}

const over: Lifetime = { live: false, instance: undefined, mountedProps: undefined };

// Device code bundles its own effect, and copies of effect share one global current-fiber slot, so
// the renderer never calls into device code from inside another call into device code: every call
// after the first waits for the current task to finish.
const later = (work: () => void) => queueMicrotask(work);

// A Device's saved value belongs to the plugin that serves its code and the component it names, so
// a new version of that code, with a new SHA-256, reads what the old one saved.
const keyOf = ({ p }: DeviceNode): DeviceKey => ({
  plugin: p.module.fetch.action.split("/").slice(0, 2).join("/"),
  export: p.export,
});

export const mountKey = (node: DeviceNode) => {
  const key = keyOf(node);
  return JSON.stringify([key.plugin, key.export, node.p.module.sha256]);
};

export const DeviceView = ({
  node,
  Tree,
  onLayout: measured,
}: {
  readonly node: DeviceNode;
  readonly Tree: ComponentType<{ readonly tree: AnyTree }>;
  readonly onLayout?: ((event: LayoutChangeEvent) => void) | undefined;
}) => {
  const { client, modules, store } = useRenderer();
  const drag = useContext(Drags);
  const [state, setState] = useState<State>(loading);
  useKeyOrder(state._tag === "Running" && state.tree !== undefined ? [state.tree] : []);
  const [attempt, setAttempt] = useState(0);
  const lifetime = useRef<Lifetime>(over);
  const size = useRef<{ readonly width: number; readonly height: number } | undefined>(undefined);
  const props = useRef(node.p.props);
  props.current = node.p.props;
  const propsKey = JSON.stringify(node.p.props);
  const id = useMemo(() => deviceId(node), [node]);
  const fetched = useRef<ReadonlyArray<string> | undefined>(undefined);
  const kept = useRef<string | undefined>(undefined);
  const keep = useRef(() => {});
  keep.current = () => {
    if (fetched.current === undefined) return;
    const these = JSON.stringify([id, fetched.current]);
    if (these === kept.current) return;
    kept.current = these;
    store.rendered(id, fetched.current);
  };
  useEffect(() => keep.current(), [store, id]);

  const end = (life: Lifetime) => {
    life.live = false;
    const mounted = life.instance;
    life.instance = undefined;
    if (mounted === undefined) return;
    later(() => {
      try {
        mounted.dispose();
      } catch {
        // The Device is gone, so no placeholder is left to show a throw from its code's dispose.
      }
    });
  };

  const fail = (life: Lifetime, problem: unknown) => {
    if (!life.live) return;
    end(life);
    setState({ _tag: "Failed", problem: problemOf(problem) });
  };

  const into = (life: Lifetime, work: (running: Instance) => void) =>
    later(() => {
      const running = life.instance;
      if (running === undefined || !life.live) return;
      try {
        work(running);
      } catch (error) {
        fail(life, error);
      }
    });

  useEffect(() => {
    const life: Lifetime = { live: true, instance: undefined, mountedProps: undefined };
    lifetime.current = life;
    setState((current) => (current._tag === "Loading" ? current : loading));
    Promise.all([modules.component(node.p.module, node.p.export), store.saved(keyOf(node))]).then(
      ([component, saved]) => {
        if (!life.live) return;
        const host: Host = {
          render: (tree) => {
            if (!life.live) return;
            const decoded = decodeDeviceTree(tree);
            fetched.current = [...refsOf(decoded).texts].sort();
            keep.current();
            setState({ _tag: "Running", tree: decoded });
          },
          call: (id, call) => {
            client.call(call).then(
              (outcome) => into(life, (running) => running.result(id, outcome)),
              (error: unknown) => fail(life, error),
            );
          },
          get saved() {
            return saved.value();
          },
          save: saved.save,
        };
        try {
          life.mountedProps = JSON.stringify(props.current);
          life.instance = component(props.current, host);
        } catch (error) {
          fail(life, `it threw "${problemOf(error)}"`);
          return;
        }
        setState((current) =>
          current._tag === "Loading" ? { _tag: "Running", tree: undefined } : current,
        );
        if (size.current !== undefined) {
          const measured = size.current;
          into(life, (running) => running.resize(measured));
        }
      },
      (error: unknown) => fail(life, error),
    );
    return () => end(life);
  }, [client, modules, store, attempt]);

  useEffect(() => {
    const life = lifetime.current;
    if (!life.live) {
      setAttempt((count) => count + 1);
      return;
    }
    if (life.instance === undefined || life.mountedProps === propsKey) return;
    life.mountedProps = propsKey;
    const next = props.current;
    into(life, (running) => running.update(next));
  }, [propsKey]);

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    size.current = { width, height };
    into(lifetime.current, (running) => running.resize({ width, height }));
    measured?.(event);
  };

  const dispatch = (event: string, value?: Schema.Json) =>
    into(lifetime.current, (running) => running.dispatch(event, value));

  const outer = useContext(OpenContext);
  const open: OpenTo | undefined =
    node.p.opens === true
      ? (call, modifiers) => {
          const opened: Open = { call, modifiers };
          dispatch("open", opened);
        }
      : outer;

  return (
    // A running component fills the space its parent gives it, as pico/layout's Tabs expects; a
    // placeholder takes only its own height, so a failed Device leaves its siblings their space.
    <View style={{ flexGrow: state._tag === "Running" ? 1 : 0 }} onLayout={onLayout}>
      {state._tag === "Failed" ? (
        <Placeholder text={`Cannot show ${node.p.export}: ${state.problem}`} />
      ) : state._tag === "Running" && state.tree !== undefined ? (
        <DispatchContext.Provider value={dispatch}>
          <OpenContext.Provider value={open}>
            <Contain
              what={node.p.export}
              onError={(error) => fail(lifetime.current, renderFailed(problemOf(error)))}
            >
              <DragTo.Provider value={undefined}>
                {drag === undefined ? (
                  <Tree tree={state.tree} />
                ) : (
                  <drag.Scope dispatch={dispatch}>
                    <Tree tree={state.tree} />
                  </drag.Scope>
                )}
              </DragTo.Provider>
            </Contain>
          </OpenContext.Provider>
        </DispatchContext.Provider>
      ) : null}
    </View>
  );
};
