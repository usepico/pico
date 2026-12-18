import { type ComponentType, useEffect, useRef } from "react";
import { type LayoutChangeEvent, ScrollView, type ScrollViewInstance } from "react-native";
import type { Resolved } from "./theme.tsx";
import { type AnyTree, keyOf, reactKey } from "./tree.ts";

export type Measured = (event: LayoutChangeEvent) => void;

export type TreeProps = { readonly tree: AnyTree; readonly onLayout?: Measured | undefined };

// The offset nearest to offset at which a viewport of the given length shows [start, start + size)
// whole, or its start when it is longer than the viewport.
export const nearest = (offset: number, length: number, start: number, size: number) =>
  start < offset || size > length
    ? start
    : start + size > offset + length
      ? start + size - length
      : offset;

interface Box {
  readonly start: number;
  readonly size: number;
}

// A ScrollView that keeps the child whose k is reveal in view: whenever reveal, that child's layout
// or the ScrollView's own size changes, it scrolls the least that shows the child whole.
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
  const boxes = useRef(new Map<string, Box>());
  const length = useRef<number | undefined>(undefined);
  const offset = useRef(0);
  const shown = useRef(reveal);
  shown.current = reveal;
  const show = () => {
    const box = shown.current === undefined ? undefined : boxes.current.get(shown.current);
    if (box === undefined || length.current === undefined) return;
    const to = nearest(offset.current, length.current, box.start, box.size);
    if (to === offset.current) return;
    offset.current = to;
    view.current?.scrollTo(horizontal ? { x: to, animated: false } : { y: to, animated: false });
  };
  useEffect(show, [reveal]);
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
    >
      {trees.map((tree, index) => {
        const k = keyOf(tree);
        const measured: Measured | undefined =
          k === undefined
            ? undefined
            : ({ nativeEvent: { layout } }) => {
                boxes.current.set(k, {
                  start: horizontal ? layout.x : layout.y,
                  size: horizontal ? layout.width : layout.height,
                });
                if (k === shown.current) show();
              };
        return <Tree key={reactKey(tree, index)} tree={tree} onLayout={measured} />;
      })}
    </ScrollView>
  );
};
