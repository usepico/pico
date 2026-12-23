import { type HandlerOptions, type PluginName, Stage } from "@usepico/kernel-api";

export interface Placed {
  readonly owner: PluginName;
  readonly options: HandlerOptions;
}

const rankOf = ({ options }: Placed) =>
  Stage.order.findIndex(({ stage }) => stage === options.stage);

export const hookOrder = <H extends Placed>(handlers: ReadonlyArray<H>): ReadonlyArray<H> =>
  handlers.toSorted((a, b) =>
    rankOf(a) !== rankOf(b)
      ? rankOf(a) - rankOf(b)
      : a.owner === b.owner
        ? 0
        : a.owner < b.owner
          ? -1
          : 1,
  );
