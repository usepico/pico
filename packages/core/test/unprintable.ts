export const noPrototype = (fields: Readonly<Record<string, string>>): object =>
  Object.assign(Object.create(null), fields);

export const errorWithMessage = (read: () => unknown): Error => {
  const error = new Error("hidden");
  Object.defineProperty(error, "message", { get: read });
  return error;
};

export const revokedProxy = (): object => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
};
