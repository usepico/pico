import * as Effect from "effect/Effect";
import { ActionFailed } from "@usepico/kernel-api";

export interface Place {
  readonly home: string;
  readonly cwd: string | undefined;
}

const isHomePath = (path: string) => path === "~" || path.startsWith("~/");

const isDriveRooted = (path: string) => /^[A-Za-z]:[\\/]/u.test(path);

const isRooted = (home: string, path: string) =>
  path.startsWith("/") || (isDriveRooted(home) && isDriveRooted(path));

const isAnchored = (home: string, path: string) => isRooted(home, path) || isHomePath(path);

const normalized = (path: string) => {
  const drive = isDriveRooted(path) ? path.slice(0, 2) : "";
  const parts: Array<string> = [];
  for (const part of path.slice(drive.length).split(drive === "" ? "/" : /[\\/]/u)) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `${drive}/${parts.join("/")}`;
};

const joined = (home: string, base: string | undefined, path: string) =>
  isHomePath(path) ? `${home}${path.slice(1)}` : isRooted(home, path) ? path : `${base}/${path}`;

export const placeOf = (
  home: string,
  cwd: string | undefined,
): Effect.Effect<Place, ActionFailed> =>
  cwd === undefined
    ? Effect.succeed({ home, cwd })
    : isAnchored(home, cwd)
      ? Effect.succeed({ home, cwd: normalized(joined(home, undefined, cwd)) })
      : Effect.fail(
          ActionFailed.failed(
            `The working directory ${cwd} is relative; give an absolute one or one starting with \`~/\`.`,
          ),
        );

const relativePathFailure = (path: string) =>
  ActionFailed.failed(
    `${path} is a relative path, and this call has no working directory; give an absolute path or one starting with \`~/\`.`,
  );

export const localOf = (place: Place, path: string) =>
  place.cwd === undefined && !isAnchored(place.home, path)
    ? undefined
    : normalized(joined(place.home, place.cwd, path));

export const resolve = (place: Place, path: string): Effect.Effect<string, ActionFailed> => {
  const local = localOf(place, path);
  return local === undefined ? Effect.fail(relativePathFailure(path)) : Effect.succeed(local);
};

export const shown = ({ cwd }: Place, path: string) => {
  if (cwd === undefined) return path;
  const prefix = cwd.endsWith("/") ? cwd : `${cwd}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
};
