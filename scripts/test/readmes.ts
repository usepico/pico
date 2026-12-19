export const withReadmes = (files: Record<string, string>): Record<string, string> => ({
  ...Object.fromEntries(
    Object.keys(files).flatMap((path) =>
      (/^(?:packages|plugins)\/[^/]+(?=\/)/u.exec(path) ?? []).map((dir) => [
        `${dir}/README.md`,
        `# @usepico/${dir.split("/")[1]}\n`,
      ]),
    ),
  ),
  ...files,
});
