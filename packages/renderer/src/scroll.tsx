import { type ComponentType, useLayoutEffect, useRef } from "react";
import {
  type HostInstance,
  type LayoutChangeEvent,
  ScrollView,
  type ScrollViewInstance,
} from "react-native";
import type { Resolved } from "./theme.tsx";
import { type AnyTree, keyOf, reactKey } from "./tree.ts";

export type Measured = (event: LayoutChangeEvent | undefined) => void;

// Tells the ScrollView around a node that the node draws no box of its own while boxless holds.
export const useBoxless = (onLayout: Measured | undefined, boxless: boolean) =>
  useLayoutEffect(() => {
    if (boxless) onLayout?.(undefined);
  }, [onLayout, boxless]);

export type TreeProps = { readonly tree: AnyTree; readonly onLayout?: Measured | undefined };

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
  readonly box: Box;
  readonly host: HostInstance | undefined;
}

// react-native-web fires no onLayout when an element only moves, and puts the element, which
// measures itself, on nativeEvent.target; React Native fires onLayout on every move.
const hostOf = ({ nativeEvent }: LayoutChangeEvent): HostInstance | undefined => {
  const target: unknown = Reflect.get(nativeEvent, "target");
  return typeof target === "object" && target !== null && "measureLayout" in target
    ? (target as HostInstance)
    : undefined;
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
  const children = useRef(new Map<string, Child>());
  const length = useRef<number | undefined>(undefined);
  const offset = useRef(0);
  const shown = useRef(reveal);
  shown.current = reveal;
  const boxOf = (x: number, y: number, width: number, height: number): Box =>
    horizontal ? { start: x, size: width } : { start: y, size: height };
  const show = () => {
    const box = shown.current === undefined ? undefined : children.current.get(shown.current)?.box;
    if (box === undefined || length.current === undefined) return;
    const to = nearest(offset.current, length.current, box.start, box.size);
    if (to === offset.current) return;
    offset.current = to;
    view.current?.scrollTo(horizontal ? { x: to, animated: false } : { y: to, animated: false });
  };
  const measure = () => {
    const k = shown.current;
    const host = k === undefined ? undefined : children.current.get(k)?.host;
    const content = view.current?.getInnerViewNode();
    if (k === undefined || host === undefined || content === undefined) return show();
    host.measureLayout(content, (x, y, width, height) => {
      if (children.current.get(k)?.host !== host) return;
      children.current.set(k, { box: boxOf(x, y, width, height), host });
      show();
    });
  };
  const order = JSON.stringify(trees.map(keyOf));
  useLayoutEffect(() => {
    const present = new Set(trees.map(keyOf));
    for (const k of children.current.keys()) if (!present.has(k)) children.current.delete(k);
    measure();
  }, [reveal, order]);
  return (
    <ScrollView
      ref={view}
      horizontal={horizontal}
      style={style}
      contentContainerStyle={contentStyle}
      scrollEventThrottle={16}
      onScroll={({ nativeEvent }) => {
        offset.current = horizontal ? nativeEvent.contentOffset.x : nativeEvent.contentOffset.y;
      }}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        length.current = horizontal ? width : height;
        onLayout?.(event);
        show();
      }}
      onContentSizeChange={measure}
    >
      {trees.map((tree, index) => {
        const k = keyOf(tree);
        const measured: Measured = (event) => {
          if (k !== undefined && event === undefined) children.current.delete(k);
          if (k !== undefined && event !== undefined) {
            const { x, y, width, height } = event.nativeEvent.layout;
            children.current.set(k, { box: boxOf(x, y, width, height), host: hostOf(event) });
          }
          if (k !== undefined && k === shown.current) show();
          else measure();
        };
        return <Tree key={reactKey(tree, index)} tree={tree} onLayout={measured} />;
      })}
    </ScrollView>
  );
};
