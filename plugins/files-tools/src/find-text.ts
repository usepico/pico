import { entryCap } from "./listing.ts";

export const findText = [
  "Find the files and folders of an absolute `folder` whose names match `query`, the text a person typed after @. It searches names, not contents; to read a file use `read`.",
  "Matching ignores case and Unicode form. A query is split at spaces and every word must match: a word matches the file name as a whole, as a prefix, as a part, or as letters in order, or the folders and name together as letters in order; a word with `/` matches along the path from the folder, so `src/ma` finds `src/main.ts`. Every other character, `#` included, stands for itself.",
  "Order: whole name or whole path, then name prefix, name part, name letters in order, folders and name; then the shorter name, the shallower path, then the path. A folder and a file rank alike. An empty query answers the shallowest entries first, at each depth folders before files, then by name.",
  "`limit` defaults to 50 and is at most 200; `more` says there were more matches than that.",
  "Left out: `.git`, `node_modules`, `.DS_Store`, `Thumbs.db`, `desktop.ini`, and what a `.gitignore` names, in the folder, in the folders above it up to its git repository, and in `.git/info/exclude`; a folder that is no git repository still follows its `.gitignore` files. The global git ignore file is not read. Other hidden files, such as `.github`, are found.",
  "A symbolic link is a row, a folder when it points to a folder, and is never entered; a link that points nowhere is left out.",
  `The folder is listed once and the list is shared by all callers: it holds ${entryCap} entries at most, for 5 seconds after it was made, and a file made since then shows within 5 seconds. A caller whose call is interrupted stops its own ranking, and a listing that nobody waits for any more stops 2 seconds later.`,
  "Listing is bounded in time (3 seconds) and entries: when it reaches either, the entries nearest the folder are kept and the answer has `complete: false`, so a deeper file may be missing. When the folder is the home folder or holds it, such as `/`, the folders Library, Desktop, Documents, Downloads, Movies, Music, Pictures and Public of the home folder, and /System, /Volumes, /dev, /proc, /sys, /private and /cores are rows but are not entered, and `complete` is false; a call whose `folder` is one of them or inside one searches it.",
  "Fails, with the folder named in the message, when `folder` is not an absolute path (`~/` starts at the home folder), does not exist, is not a folder, or cannot be read.",
].join(" ");
