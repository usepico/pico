# What a page can do

- Only the app's own page pairs. No host's web view can open the camera, the microphone or the motion sensors. The scanner reads the camera natively.
- A host's web view serves its page's files and nothing else of the app: no `/_capacitor_file_`, no HTTP proxy, no path that climbs out of the folder. Capacitor's WebView, cookie, HTTP and system bar plugins are off or replaced.
- It loads no frame but `frame.html` at the root of its origin.
- It opens a link in a new window in the system's app only for http, https and mailto.
- The home file is read only by the page of the home `bun run mobile` started.
- Only this package uses Capacitor.
