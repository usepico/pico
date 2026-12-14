// Preloaded into a source run: the daemon module throws when it evaluates, so the entry's import of it rejects.
Bun.plugin({
  name: "daemon-fails-to-load",
  setup(build) {
    build.onLoad({ filter: /\/packages\/daemon\/src\/index\.ts$/u }, () => ({
      contents: 'throw new Error("the daemon module failed to load");',
      loader: "js",
    }));
  },
});
