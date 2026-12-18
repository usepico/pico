import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { DeviceTree, Node } from "@usepico/ui-api";

// A tree as the renderer holds it: each node decoded on its own, so a node this renderer cannot
// read, such as one a newer daemon sends, becomes a Gap in place of its subtree alone.
export type Tree<N> =
  | string
  | {
      readonly _tag: "Node";
      readonly node: Exclude<N, string>;
      readonly children: ReadonlyArray<Tree<N>>;
    }
  | { readonly _tag: "Gap"; readonly what: string };

const isNode = <N>(value: N): value is Exclude<N, string> => typeof value !== "string";

const decoder = <N>(schema: Schema.Codec<N>) => {
  const shallow = Schema.decodeUnknownOption(schema);
  const decode = (value: unknown): Tree<N> => {
    if (typeof value === "string") return value;
    if (!Predicate.isObject(value) || Array.isArray(value))
      return { _tag: "Gap", what: "a value that is not a node" };
    const t = "t" in value && typeof value.t === "string" ? value.t : "a node without a type";
    const children = "c" in value ? value.c : [];
    const node = shallow(Object.fromEntries(Object.entries(value).filter(([key]) => key !== "c")));
    if (Option.isNone(node) || !isNode(node.value) || !Array.isArray(children))
      return { _tag: "Gap", what: t };
    return { _tag: "Node", node: node.value, children: children.map(decode) };
  };
  return decode;
};

export type DaemonTree = Tree<Node>;
export const decodeDaemonTree: (value: unknown) => DaemonTree = decoder(Node);

export type DeviceTreeOf = Tree<DeviceTree>;
export const decodeDeviceTree: (value: unknown) => DeviceTreeOf = decoder(DeviceTree);

export type AnyTree = Tree<Node | DeviceTree>;
export type AnyNode = Exclude<Node | DeviceTree, string>;

export const keyOf = (tree: AnyTree): string | undefined =>
  typeof tree === "string" || tree._tag === "Gap" ? undefined : tree.node.k;

export const reactKey = (tree: AnyTree, index: number): string => {
  const k = keyOf(tree);
  return k === undefined ? String(index) : `k${k}`;
};

export const keysIn = (trees: ReadonlyArray<AnyTree>): ReadonlyArray<string | undefined> =>
  trees.flatMap((tree) => [
    keyOf(tree),
    ...(typeof tree === "string" || tree._tag === "Gap" ? [] : keysIn(tree.children)),
  ]);
