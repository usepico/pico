const schemes = new Set(["http:", "https:", "mailto:"]);

export const externalAddress = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && schemes.has(parsed.protocol) ? parsed.href : null;
};
