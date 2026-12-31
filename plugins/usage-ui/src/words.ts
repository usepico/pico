export const tokens = (count: number) => {
  if (count < 1_000) return `${count}`;
  if (count < 10_000) return `${Number((count / 1_000).toFixed(1))}k`;
  if (count < 999_500) return `${Math.round(count / 1_000)}k`;
  return `${Number((count / 1_000_000).toFixed(1))}M`;
};

// Two decimals from one cent up. Below it the first two significant digits show, so that a reply that
// cost a fraction of a cent does not read as nothing.
export const dollars = (amount: number) => {
  if (amount >= 0.01 || amount === 0) return `$${amount.toFixed(2)}`;
  const shown = amount.toFixed(Math.min(1 - Math.floor(Math.log10(amount)), 20));
  return Number(shown) >= 0.01 ? "$0.01" : `$${shown}`;
};
