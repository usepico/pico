// Runs the worker of pdf.js, whose address is the first message. pdf.js leaves out a picture that is too large and
// writes it to the console only, so this tells the window.
console.warn = (line) => {
  if (line.includes("Image exceeded maximum allowed size")) postMessage("left out");
};

// What the window sends while pdf.js loads, which would find no one to hear it.
const held = [];
const hold = ({ data }) => held.push(data);

const start = async ({ data: address }) => {
  addEventListener("message", hold);
  await import(address);
  removeEventListener("message", hold);
  for (const data of held) dispatchEvent(new MessageEvent("message", { data }));
};
addEventListener("message", (first) => start(first).catch(reportError), { once: true });
