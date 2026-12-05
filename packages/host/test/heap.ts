import { heapStats } from "bun:jsc";

// One full collection can leave garbage from just before it alive; the second frees it.
export const liveObjects = () => {
  Bun.gc(true);
  Bun.gc(true);
  return heapStats().objectCount;
};
