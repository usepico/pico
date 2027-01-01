const web = new Set(["http:", "https:", "mailto:"]);

export const webHref = (target: string) => {
  const url = URL.parse(target);
  return url !== null && web.has(url.protocol) ? url.href : undefined;
};

// A destination that names a file on this machine: no scheme, no host after //, and not empty or a fragment.
export const isLocalDestination = (target: string) =>
  target !== "" &&
  !target.startsWith("#") &&
  !/^[a-z][a-z\d+.-]*:/iu.test(target) &&
  !target.startsWith("//");
