const widest = 230;
// Below this width of the window the name gives way, down to narrowest at the narrowest window the app keeps usable.
const roomyWindow = 820;
const narrowestWindow = 480;
const narrowest = 90;

// The widest the name of a host may be, in CSS pixels, for a window of the given width: 230, and less in a window narrower
// than 820, so that the name never covers the button that follows it. In a window narrower than 480 the name is left out and
// the button is the icon and the chevron.
export const nameMax = (windowWidth: number) =>
  windowWidth < narrowestWindow
    ? 0
    : Math.round(
        Math.min(
          widest,
          Math.max(
            narrowest,
            widest -
              ((roomyWindow - windowWidth) * (widest - narrowest)) /
                (roomyWindow - narrowestWindow),
          ),
        ),
      );
