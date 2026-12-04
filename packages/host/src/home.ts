import type * as Path from "effect/Path";

export interface Home {
  readonly picoToml: string;
  readonly plugins: string;
  readonly state: string;
  readonly database: string;
  readonly data: string;
}

export const homeAt = (path: Path.Path, home: string): Home => {
  const root = path.resolve(home);
  return {
    picoToml: path.join(root, "user", "pico.toml"),
    plugins: path.join(root, "user", "plugins"),
    state: path.join(root, "state"),
    database: path.join(root, "state", "pico.db"),
    data: path.join(root, "data"),
  };
};
