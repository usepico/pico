import * as Host from "@usepico/host";
import { builtinPackages } from "./builtins.ts";

export { dataDir, type DependencyFolder, dependencyFolders } from "@usepico/host";

export const checkUserPlugins = (options: {
  readonly home: string;
  readonly release: string;
  readonly version: string;
}) => Host.checkUserPlugins({ ...options, builtin: builtinPackages });

export const checkConfig = (options: { readonly home: string; readonly release: string }) =>
  Host.checkConfig({ ...options, builtin: builtinPackages });
