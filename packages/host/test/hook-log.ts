const logs = new Map<string, Array<string>>();

export const hookLogAt = (home: string): Array<string> => {
  const known = logs.get(home);
  if (known !== undefined) return known;
  const made: Array<string> = [];
  logs.set(home, made);
  return made;
};

export const homeOf = (dataDir: string) => dataDir.slice(0, dataDir.lastIndexOf("/data/"));
