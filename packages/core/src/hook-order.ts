import * as Effect from "effect/Effect";
import type { HandlerOptions, PluginId } from "@pico/plugin-api";
import { HookOrder, LoadFailed } from "./load-failed.ts";
import { topoSort } from "./topo-sort.ts";

export interface Placed {
  readonly owner: PluginId;
  readonly options: HandlerOptions;
}

interface Node<H> {
  readonly handler: H;
  readonly owner: PluginId;
  readonly index: number;
  readonly group: number;
}

const groupOf = ({ before, after }: HandlerOptions): number =>
  before === "*" ? 0 : after === "*" ? 2 : 1;

const listed = (list: HandlerOptions["before"], plugin: PluginId): boolean =>
  Array.isArray(list) && list.includes(plugin);

export const hookOrder = <H extends Placed>(
  hook: HookOrder["hook"],
  handlers: ReadonlyArray<H>,
): Effect.Effect<ReadonlyArray<H>, LoadFailed> =>
  Effect.gen(function* () {
    const failed = (conflict: HookOrder["conflict"], plugins: ReadonlyArray<PluginId>) =>
      new LoadFailed({
        reason: new HookOrder({ hook, conflict, plugins: [...new Set(plugins)] }),
      });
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
    const named = (first: Node<H>, then: Node<H>): boolean =>
      first !== then &&
      (listed(first.handler.options.before, then.owner) ||
        listed(then.handler.options.after, first.owner));
    for (const node of nodes) {
      if (node.handler.options.before === "*" && node.handler.options.after === "*")
        return yield* failed("group", [node.owner]);
      const against = nodes.find((then) => named(node, then) && node.group > then.group);
      if (against !== undefined) return yield* failed("group", [node.owner, against.owner]);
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
    const sorted = topoSort(nodes, (node) => prerequisites.get(node) ?? []);
    if (sorted._tag === "Cycle")
      return yield* failed(
        "cycle",
        sorted.cycle.map((node) => node.owner),
      );
    return sorted.order.map((node) => node.handler);
  });
