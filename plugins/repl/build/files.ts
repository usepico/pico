// The plugin starts kernel/main.ts beside the directory of its bundle, as it does beside src/.
export const files = () => ({ "kernel/main.ts": `${import.meta.dirname}/../kernel/main.ts` });
