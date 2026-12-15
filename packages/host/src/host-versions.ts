import effectPackage from "effect/package.json" with { type: "json" };
import kernelApiPackage from "../../kernel-api/package.json" with { type: "json" };
import type { Built } from "./compat.ts";

export const hostVersions: Built = {
  kernelApi: kernelApiPackage.version,
  effect: effectPackage.version,
};
