const web = new Set(["http:", "https:", "mailto:"]);

export const webHref = (target: string) => {
  const url = URL.parse(target);
  return url !== null && web.has(url.protocol) ? url.href : undefined;
};
