# @usepico/html-ui

Shows a `.html` or `.htm` file as a page in the file page, in a sandboxed frame that uses pico's theme.

![An HTML file shown as a page, with the switch between the page and its source above it](docs/page.png)

## How it behaves

- The file page offers the page view for text files whose name ends in `.html` or `.htm`, in any case.
- A page runs its scripts in a sandbox. It gets pico's theme and font, and reads no storage or cookie of pico. The desktop refuses every permission it asks for.
- A click on a link with an `http`, `https` or `mailto` address opens it in your own browser. Other links do nothing, and so does a link whose click the page cancels. `#part` scrolls the page.
- Window shortcuts do not run while the page has the focus.
- A file over 1 MiB shows a notice with the source one click away. A changed file replaces the page where it was, with its scroll place kept.
- A tab that shows the file comes back at the place its reader scrolled to after a reload, a restart and a move. A page in a reply keeps none.

## Watch out

- A page loads from the network and sends what it holds anywhere, so put nothing in it that must stay on the device. `127.0.0.1` is the device whose screen shows the page, so on the phone it is the phone.
- A page that sets `location`, refreshes or calls `form.submit()` navigates the frame away and loses its state. The desktop window then shows an error page and the page again, once.
- Code that shows HTML in its own view uses `HtmlView`: [Show HTML](docs/show-html.md).
- What the sandbox allows, and how links and forms behave: [The sandbox](docs/sandbox.md).
