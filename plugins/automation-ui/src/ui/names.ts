// An automation's name is <plugin>/<name>, and a plugin's name has a slash too, as acme/ci/check says.
export const pluginOf = (automation: string) =>
  automation.slice(0, Math.max(0, automation.lastIndexOf("/")));

export const shortName = (automation: string) => automation.slice(automation.lastIndexOf("/") + 1);
