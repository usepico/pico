// What a view that scrolls within itself, such as a frame, sends up through the DOM as its reader scrolls it:
// a bubbling CustomEvent whose detail is the number of pixels from the top. The element that holds the view
// keeps it as the place.
export const scrolledEvent = "pico-scrolled";
