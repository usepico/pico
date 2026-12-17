import type { Workspace } from "./api.ts";

export const workspacePart = ({ id, name, projects }: Workspace) =>
  [
    `Workspace: ${name} (${id})`,
    `Projects: ${projects.length === 0 ? "none" : projects.join(", ")}`,
  ].join("\n");

export const groupDescription =
  "Create, list and change workspaces: named groups of sessions, each with the project folders its sessions work on.";
