export const tokens = (count: number) => Math.round(count).toLocaleString("en-US");

// Two decimals from one cent up. Below it the first two significant digits show, so that a reply that
// cost a fraction of a cent does not read as nothing.
export const dollars = (amount: number) => {
  if (amount >= 0.01 || amount === 0) return `$${amount.toFixed(2)}`;
  const shown = amount.toFixed(Math.min(1 - Math.floor(Math.log10(amount)), 20));
  return Number(shown) >= 0.01 ? "$0.01" : `$${shown}`;
};
