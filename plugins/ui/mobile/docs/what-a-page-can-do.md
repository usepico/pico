# What a page can do

- Only the app's own page pairs. No host's web view can open the camera, the microphone or the motion sensors. The scanner reads the camera natively.
- A host's web view serves its page's files and nothing else of the app: no `/_capacitor_file_`, no HTTP proxy, no path that climbs out of the folder. Capacitor's WebView, cookie, HTTP and system bar plugins are off or replaced.
- It loads no frame but `frame.html` at the root of its origin.
- It opens a link in a new window in the system's app only for http, https and mailto.
- The home file is read only by the page of the home `bun run mobile` started.
- Only this package uses Capacitor.
- It hears how many sessions wait on the user's other hosts, as `othersNeedYou` in its `host` event, and nothing else of them.
- It is asked to open a session when the user taps one in the bar. It must ask to hear `openSession` before it says where it is, or the app drops the request. The event carries no session: the page calls `Shell.takeSession`, which answers the session once, and nothing when the request is over (another host or the Hosts screen shows, 20 seconds passed, or it was taken). A page asks once when it starts to listen, too. The page opens the session at once, asks its pico whether it exists, and goes back if it does not and the page is still on top.
