import type * as Electron from "electron";
import type { FolderAnswer } from "../launch.ts";

export type ShowFolderDialog = (
  options: Electron.OpenDialogOptions,
) => Promise<Pick<Electron.OpenDialogReturnValue, "canceled" | "filePaths">>;

// Answers each ask of one window for a folder. No dialog opens over one that is open already.
export const folderDialog = (show: ShowFolderDialog) => {
  let open = false;
  return async (): Promise<FolderAnswer> => {
    if (open) return { _tag: "Cancelled" };
    open = true;
    try {
      const { canceled, filePaths } = await show({
        properties: ["openDirectory", "createDirectory"],
      });
      const [path] = filePaths;
      return canceled || path === undefined ? { _tag: "Cancelled" } : { _tag: "Chosen", path };
    } catch (error) {
      return { _tag: "Failed", reason: error instanceof Error ? error.message : String(error) };
    } finally {
      open = false;
    }
  };
};
