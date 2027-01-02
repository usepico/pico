# @usepico/pdf-ui

Shows a `.pdf` file as its pages in the file page, on the desktop and on the phone.

![A report in the file page, with its title, its text and a chart](docs/page.png)

## How it behaves

- The file page offers this view for every file whose name ends in `.pdf`.
- The pages stand under each other, as wide as the file page. You can select and copy their text.
- A link with an `http`, `https` or `mailto` address opens in your own browser or mail app, and a link inside the PDF goes to its page. Other links do nothing.
- When the file changes, the new pages replace the old ones where you are. While the new file is cut or broken, the last pages stay, with a line that says so.
- A tab comes back at the page you left, on the desktop and on the phone, after the app restarts. Closing the tab ends it.
- A PDF you opened before opens again while pico is not connected.
- [pdf.js](https://mozilla.github.io/pdf.js/) reads the file in a worker, which ends with the tab. It runs no script of a PDF and loads nothing from the network.

## Watch out

- There is no zoom, search, printing, password field or form input. On the desktop, "Open in default app" in the bar opens the file in another program.
- Text whose font is not in the PDF is drawn with one of the device's fonts.
- Some Chinese, Japanese and Korean text and some scans need a data file, which pico sends at the first use. When it is missing, a line below the pages says so.
- A picture of more than 150 million pixels, or 40 million on a phone, is left out, and a line below the pages says that some pictures are missing.
