import {
  type ComponentType,
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type HostInstance,
  type LayoutChangeEvent,
  ScrollView,
  type ScrollViewInstance,
} from "react-native";
import { InText } from "./text.tsx";
import type { Resolved } from "./theme.tsx";
import { type AnyTree, keysIn, reactKey } from "./tree.ts";

export type Measured = (event: LayoutChangeEvent | undefined) => void;

// Tells the ScrollView around a node that the node draws no box of its own while boxless holds.
export const useBoxless = (onLayout: Measured | undefined, boxless: boolean) =>
  useLayoutEffect(() => {
    if (boxless) onLayout?.(undefined);
  }, [onLayout, boxless]);

export type TreeProps = { readonly tree: AnyTree; readonly onLayout?: Measured | undefined };

const Reporting = createContext<Revealer | undefined>(undefined);

// react-native-web fires no onLayout when an element only moves, and puts the element, which
// measures itself, on nativeEvent.target; React Native fires onLayout on every move, and puts the
// element on the event's own target.
const hostOf = ({ target, nativeEvent }: LayoutChangeEvent): HostInstance | undefined => {
  if (typeof target === "object") return target;
  const element: unknown = Reflect.get(nativeEvent, "target");
  return typeof element === "object" && element !== null && "measureLayout" in element
    ? (element as HostInstance)
    : undefined;
};

// A node inside a ScrollView reports each layout to the nearest one; a node with a key also hands
// over the host that measures it, until it unmounts or takes another key.
export const useReported = (
  k: string | undefined,
  onLayout: Measured | undefined,
): Measured | undefined => {
  const reveals = useContext(Reporting);
  const inText = useContext(InText);
  const reporting = inText ? undefined : reveals;
  const host = useRef<HostInstance | undefined>(undefined);
  useLayoutEffect(() => {
    if (reporting === undefined || k === undefined) return undefined;
    if (host.current !== undefined) reporting.report(k, host.current);
    return () => reporting.report(k, undefined);
  }, [reporting, k]);
  const reported = useCallback<Measured>(
    (event) => {
      host.current = event === undefined ? undefined : hostOf(event);
      reporting?.report(k, host.current);
      onLayout?.(event);
    },
    [reporting, k, onLayout],
  );
  return reporting === undefined ? onLayout : reported;
};

// A drag ghost draws outside every ScrollView, though React hands it the context of its source.
export const Unreported = ({ children }: { readonly children: ReactNode }) => (
  <Reporting.Provider value={undefined}>{children}</Reporting.Provider>
);

// Nodes that only change places draw no new layout, so the nearest ScrollView measures again
// whenever the React keys of the trees a node draws, or the node keys inside them, change order.
export const useKeyOrder = (
  trees: ReadonlyArray<AnyTree>,
  reactKeys: ReadonlyArray<string> = [],
) => {
  const reveals = useContext(Reporting);
  const order = JSON.stringify([reactKeys, keysIn(trees)]);
  useLayoutEffect(() => reveals?.measure(), [reveals, order]);
};

const nearest = (offset: number, length: number, start: number, size: number) =>
  start < offset || size > length
    ? start
    : start + size > offset + length
      ? start + size - length
      : offset;

interface Box {
  readonly start: number;
  readonly size: number;
}

interface Child {
  readonly host: HostInstance;
  readonly box: Box | undefined;
}

interface Shown {
  readonly horizontal: boolean;
  readonly reveal: string | undefined;
}

type Revealer = ReturnType<typeof revealer>;

const revealer = (view: RefObject<ScrollViewInstance | null>, shown: RefObject<Shown>) => {
  const children = new Map<string, Child>();
  let length: number | undefined;
  let offset = 0;
  const show = () => {
    const { horizontal, reveal } = shown.current;
    const box = reveal === undefined ? undefined : children.get(reveal)?.box;
    if (box === undefined || length === undefined) return;
    const to = nearest(offset, length, box.start, box.size);
    if (to === offset) return;
    offset = to;
    view.current?.scrollTo(horizontal ? { x: to, animated: false } : { y: to, animated: false });
  };
  const measure = () => {
    const k = shown.current.reveal;
    const host = k === undefined ? undefined : children.get(k)?.host;
    // React Native's getInnerViewNode answers a node number, which measureLayout ignores.
    const content = view.current?.getInnerViewRef();
    if (k === undefined || host === undefined || content == null) return;
    host.measureLayout(content, (x, y, width, height) => {
      if (children.get(k)?.host !== host) return;
      const box = shown.current.horizontal ? { start: x, size: width } : { start: y, size: height };
      children.set(k, { host, box });
      show();
    });
  };
  const report = (k: string | undefined, host: HostInstance | undefined) => {
    if (k !== undefined && host === undefined) children.delete(k);
    if (k !== undefined && host !== undefined && children.get(k)?.host !== host)
      children.set(k, { host, box: undefined });
    measure();
  };
  return {
    report,
    measure,
    scrolled: (to: number) => {
      offset = to;
    },
    resized: (to: number) => {
      length = to;
      show();
    },
  };
};

export const Scroll = ({
  horizontal,
  reveal,
  style,
  contentStyle,
  onLayout,
  trees,
  Tree,
}: {
  readonly horizontal: boolean;
  readonly reveal: string | undefined;
  readonly style: Resolved;
  readonly contentStyle: Resolved;
  readonly onLayout: Measured | undefined;
  readonly trees: ReadonlyArray<AnyTree>;
  readonly Tree: ComponentType<TreeProps>;
}) => {
  const view = useRef<ScrollViewInstance>(null);
  const shown = useRef<Shown>({ horizontal, reveal });
  shown.current = { horizontal, reveal };
  const [reveals] = useState(() => revealer(view, shown));
  const order = JSON.stringify(keysIn(trees));
  useLayoutEffect(reveals.measure, [reveal, order]);
  return (
    <ScrollView
      ref={view}
      horizontal={horizontal}
      style={style}
      contentContainerStyle={contentStyle}
      scrollEventThrottle={16}
      onScroll={({ nativeEvent }) =>
        reveals.scrolled(horizontal ? nativeEvent.contentOffset.x : nativeEvent.contentOffset.y)
      }
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        onLayout?.(event);
        reveals.resized(horizontal ? width : height);
      }}
      onContentSizeChange={reveals.measure}
    >
      <Reporting.Provider value={reveals}>
        {trees.map((tree, index) => (
          <Tree key={reactKey(tree, index)} tree={tree} />
        ))}
      </Reporting.Provider>
    </ScrollView>
  );
};
