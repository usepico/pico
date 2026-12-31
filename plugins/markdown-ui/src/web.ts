const web = new Set(["http:", "https:", "mailto:"]);

export const webHref = (target: string) => {
  const url = URL.parse(target);
  return url !== null && web.has(url.protocol) ? url.href : undefined;
};

// A destination that names a place on this machine: no scheme, and no host after //.
export const isLocalDestination = (target: string) =>
  !/^[a-z][a-z\d+.-]*:/iu.test(target) && !target.startsWith("//");
