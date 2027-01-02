import { spawnSync } from "node:child_process";
import { requiredAssets } from "./assets.ts";

const gh = (args: ReadonlyArray<string>) =>
  spawnSync("gh", args, { encoding: "utf8", maxBuffer: 1024 ** 3 });

export const run = (args: ReadonlyArray<string>): string => {
  const result = gh(args);
  if (result.status !== 0) throw new Error(`gh ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout;
};

export interface ReleaseView {
  readonly isDraft: boolean;
  readonly name: string;
  readonly body: string;
  readonly assets: ReadonlyArray<{
    readonly name: string;
    readonly state: string;
    readonly digest: string | null;
  }>;
}

export const view = (tag: string): ReleaseView | undefined => {
  const result = gh(["release", "view", tag, "--json", "isDraft,name,body,assets"]);
  if (result.status === 0) return JSON.parse(result.stdout) as ReleaseView;
  if (/release not found/u.test(result.stderr)) return undefined;
  throw new Error(`gh release view ${tag} failed: ${result.stderr.trim()}`);
};

export const uploaded = (release: ReleaseView | undefined, name: string) =>
  release?.assets.find((asset) => asset.name === name && asset.state === "uploaded");

// Nightly and the update pointer both move only to a version that has every file of every platform.
export const requireComplete = (version: string, moving: string): ReleaseView => {
  const source = view(version);
  const missing = requiredAssets(version).filter((name) => uploaded(source, name) === undefined);
  if (source === undefined || source.isDraft || missing.length > 0)
    throw new Error(
      `${version} is not fully published (${source === undefined ? "no release" : source.isDraft ? "a draft" : `missing or unfinished ${missing.join(", ")}`}), so ${moving} stays where it is`,
    );
  return source;
};
