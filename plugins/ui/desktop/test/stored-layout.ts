// A stored layout of two Panels whose second tab holds props its Feature rejects.
export const rejectedPropsLayout = JSON.stringify({
  current: "space-1",
  spaces: [
    {
      id: "space-1",
      title: "Space 1",
      dock: {
        grid: {
          root: {
            type: "branch",
            data: [
              {
                type: "leaf",
                data: { views: ["tab-1"], activeView: "tab-1", id: "1" },
                size: 50,
              },
              {
                type: "leaf",
                data: { views: ["tab-2"], activeView: "tab-2", id: "2" },
                size: 50,
              },
            ],
            size: 100,
          },
          width: 100,
          height: 100,
          orientation: "HORIZONTAL",
        },
        panels: {
          "tab-1": {
            id: "tab-1",
            contentComponent: "tab",
            title: "acme/todo/list",
            params: { feature: "acme/todo/list", props: {} },
          },
          "tab-2": {
            id: "tab-2",
            contentComponent: "tab",
            title: "acme/todo/item",
            params: { feature: "acme/todo/item", props: { sesion: 1 } },
          },
        },
        activeGroup: "1",
      },
      recent: ["1", "2"],
    },
  ],
});
