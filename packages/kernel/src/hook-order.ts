import * as Result from "effect/Result";
import type { HandlerOptions, PluginName } from "@usepico/kernel-api";
import type { OffReason } from "./plugin-statuses.ts";
import { topoSort } from "./topo-sort.ts";

type HookOrder = Extract<OffReason, { readonly _tag: "HookOrder" }>;

export type HookConflicts = ReadonlyArray<readonly [PluginName, HookOrder]>;

export interface Placed {
  readonly owner: PluginName;
  readonly options: HandlerOptions;
}

interface Node<H> {
  readonly handler: H;
  readonly owner: PluginName;
  readonly index: number;
  readonly group: number;
}

const groupOf = ({ before, after }: HandlerOptions): number =>
  before === "*" ? 0 : after === "*" ? 2 : 1;

const listed = (list: HandlerOptions["before"], plugin: PluginName): boolean =>
  Array.isArray(list) && list.includes(plugin);

export const hookOrder = <H extends Placed>(
  hook: string,
  handlers: ReadonlyArray<H>,
): Result.Result<ReadonlyArray<H>, HookConflicts> => {
  const nodes: ReadonlyArray<Node<H>> = handlers
    .map((handler, index) => ({
      handler,
      owner: handler.owner,
      index,
      group: groupOf(handler.options),
    }))
    .toSorted((a, b) =>
      a.group !== b.group
        ? a.group - b.group
        : a.owner !== b.owner
          ? a.owner < b.owner
            ? -1
            : 1
          : a.index - b.index,
    );
  const declarers = (first: Node<H>, then: Node<H>): ReadonlyArray<PluginName> =>
    first === then
      ? []
      : [
          ...(listed(first.handler.options.before, then.owner) ? [first.owner] : []),
          ...(listed(then.handler.options.after, first.owner) ? [then.owner] : []),
        ];
  const named = (first: Node<H>, then: Node<H>): boolean => declarers(first, then).length > 0;
  const conflicts: Array<readonly [PluginName, HookOrder]> = [];
  const conflict = (
    kind: HookOrder["conflict"],
    owners: ReadonlyArray<PluginName>,
    against: ReadonlyArray<PluginName>,
  ) => {
    const plugins = [...new Set(owners)];
    for (const plugin of new Set(against))
      conflicts.push([
        plugin,
        {
          _tag: "HookOrder",
          hook,
          conflict: kind,
          plugins: plugins.filter((other) => other !== plugin),
        },
      ]);
  };
  for (const node of nodes) {
    if (node.handler.options.before === "*" && node.handler.options.after === "*")
      conflict("wildcard", [node.owner], [node.owner]);
    for (const then of nodes)
      if (named(node, then) && node.group > then.group)
        conflict("wildcard", [node.owner, then.owner], declarers(node, then));
  }
  const prerequisites = new Map(
    nodes.map((then) => [
      then,
      nodes.filter(
        (first) =>
          first.group === then.group &&
          (named(first, then) || (first.owner === then.owner && first.index < then.index)),
      ),
    ]),
  );
  const { order, cycles } = topoSort(nodes, (node) => prerequisites.get(node) ?? []);
  for (const cycle of cycles)
    conflict(
      "cycle",
      cycle.map((node) => node.owner),
      cycle.flatMap((first) => cycle.flatMap((then) => declarers(first, then))),
    );
  return conflicts.length === 0
    ? Result.succeed(order.map((node) => node.handler))
    : Result.fail(conflicts);
};
