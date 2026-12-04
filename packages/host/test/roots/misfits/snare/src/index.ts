export default {
  get api(): never {
    throw new Error("the snare fixture's api getter throws");
  },
};
