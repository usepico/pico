import type { ContextUsage } from "@usepico/compaction/api";

export interface Words {
  readonly label: string;
  readonly name: string;
  readonly tip: ReadonlyArray<string>;
  readonly ring: number | null;
  readonly warning: boolean;
}

export const tokens = (count: number) => {
  if (count < 1_000) return `${count}`;
  if (count < 10_000) return `${Number((count / 1_000).toFixed(1))}k`;
  if (count < 999_500) return `${Math.round(count / 1_000)}k`;
  return `${Number((count / 1_000_000).toFixed(1))}M`;
};

const prefix = "Context window usage:";
const asOf = "as of last reply";
const compacted = "Compacted. Updates after the next reply.";

// The amount format of pico/usage-ui, which a plugin cannot import: plugins reach each other only through /api.
const dollars = (amount: number) => {
  if (amount >= 0.01 || amount === 0) return `$${amount.toFixed(2)}`;
  const shown = amount.toFixed(Math.min(1 - Math.floor(Math.log10(amount)), 20));
  return Number(shown) >= 0.01 ? "$0.01" : `$${shown}`;
};

export const costLine = (cost: number) => `Session cost (est.) ${dollars(cost)}`;

export const wordsOf = ({ used, contextWindow, compactsAbove }: ContextUsage): Words => {
  if (used === null)
    return {
      label: "–",
      name: `${prefix} not measured since the last compaction`,
      tip: [compacted],
      ring: contextWindow === null ? null : 0,
      warning: false,
    };
  if (contextWindow === null)
    return {
      label: tokens(used),
      name: `${prefix} ${tokens(used)} tokens used`,
      tip: [`${tokens(used)} tokens used · ${asOf}`],
      ring: null,
      warning: false,
    };
  const percent = Math.round((100 * used) / contextWindow);
  const warning = compactsAbove !== null && used > compactsAbove;
  return {
    label: `${percent}%`,
    name: `${prefix} ${percent}%`,
    tip: [
      `${tokens(used)} / ${tokens(contextWindow)} tokens · ${asOf}`,
      ...(warning
        ? [`Compacts automatically above ${Math.round((100 * compactsAbove) / contextWindow)}%`]
        : []),
    ],
    ring: Math.min(percent, 100),
    warning,
  };
};
