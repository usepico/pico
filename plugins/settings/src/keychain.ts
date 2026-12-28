export interface Keychain {
  readonly get: (service: string, name: string) => Promise<string | null>;
  readonly set: (service: string, name: string, value: string) => Promise<void>;
  readonly delete: (service: string, name: string) => Promise<void>;
}

// persist "local" keeps a Windows credential on this computer; Bun ignores it elsewhere.
export const bunKeychain: Keychain = {
  get: (service, name) => Bun.secrets.get({ service, name }),
  set: (service, name, value) => Bun.secrets.set({ service, name, value, persist: "local" }),
  delete: async (service, name) => {
    await Bun.secrets.delete({ service, name });
  },
};
