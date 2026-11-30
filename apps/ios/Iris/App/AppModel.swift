import Foundation
import Observation

/// App-wide state shared by every tab. Injected into the SwiftUI environment by `IrisApp`;
/// feature views can read it with `@Environment(AppModel.self)` (or the individual services:
/// `@Environment(NetworkMonitor.self)`, `@Environment(AIService.self)`,
/// `@Environment(RemoteConfigService.self)`, `@Environment(FirebaseBootstrap.self)`).
/// Every service also has a `.shared` singleton for non-view code.
@MainActor
@Observable
final class AppModel {
    let network: NetworkMonitor
    let firebase: FirebaseBootstrap
    let remoteConfig: RemoteConfigService
    let ai: AIService
    let auth: AuthService

    private var started = false

    init() {
        self.network = .shared
        self.firebase = .shared
        self.remoteConfig = .shared
        self.ai = .shared
        self.auth = .shared
    }

    /// Starts background services. Never throws: every cloud step degrades to "cloud unavailable".
    func start() async {
        guard !started else { return }
        started = true
        network.start()
        ai.refreshAvailability()
        ai.prewarmOnDevice()
        guard firebase.isConfigured else { return }
        FirestoreService.shared.configure()
        async let signIn: Void = auth.signInAnonymouslyIfNeeded()
        async let fetch: Void = remoteConfig.fetchAndActivate()
        _ = await (signIn, fetch)
        ai.refreshAvailability()
    }

    /// Call when the network comes back to retry cloud set-up steps that failed offline.
    func networkDidReconnect() async {
        guard firebase.isConfigured else { return }
        if auth.uid == nil { await auth.signInAnonymouslyIfNeeded() }
        await remoteConfig.fetchAndActivate()
        ai.refreshAvailability()
    }
}
