import SwiftUI
import IrisCore

@main
struct IrisApp: App {
    @State private var model: AppModel
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // Firebase must be configured (App Check factory first) before any other Firebase call.
        // Without GoogleService-Info.plist this is a no-op and the app runs offline-only.
        FirebaseBootstrap.shared.configureIfPossible()
        _model = State(initialValue: AppModel())
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .environment(model.network)
                .environment(model.ai)
                .environment(model.remoteConfig)
                .environment(model.firebase)
                .tint(IrisTheme.accent)
                .task {
                    Self.drainSharedInbox()
                    await model.start()
                }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Self.drainSharedInbox() }
        }
    }

    /// Text shared through the IrisShare extension waits in the App Group inbox. Each text was already
    /// previewed and confirmed by the user in the share sheet; here it goes through the same codec path as
    /// pasted text (BoardStore.ingest), as DATA only. The board shows the usual scan summary.
    /// Without the App Group (unsigned Debug builds) the inbox is unavailable and this is a no-op.
    /// Returns true when shared text was handed to the board (RootView then switches to the Board tab).
    @MainActor @discardableResult
    static func drainSharedInbox(_ inbox: SharedInbox = .standard, store: BoardStore? = nil) -> Bool {
        guard inbox.isAvailable else { return false }
        let store = store ?? BoardStore.shared
        let items = inbox.drain()
        guard !items.isEmpty else { return false }
        // One scan so the board's summary counts everything that arrived since the last launch.
        let text = items.map(\.text).joined(separator: "\n\n")
        store.ingest(text: text, origin: .sms)
        NotificationCenter.default.post(name: .irisSharedTextArrived, object: nil)
        return true
    }
}

extension Notification.Name {
    /// Posted after text shared into Iris was added to the board.
    static let irisSharedTextArrived = Notification.Name("iris.sharedTextArrived")
}
