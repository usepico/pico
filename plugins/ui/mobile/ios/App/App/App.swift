import SwiftUI

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            HostScreenView()
                .ignoresSafeArea(.container)
                .onOpenURL { url in
                    HostScreen.open(link: url.absoluteString)
                }
        }
    }
}
