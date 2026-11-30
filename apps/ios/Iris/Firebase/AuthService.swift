import Foundation
import Observation
#if canImport(FirebaseAuth)
import FirebaseAuth
#endif

/// Anonymous Firebase Authentication. Offline or unconfigured: `uid` stays nil, never throws.
@MainActor
@Observable
final class AuthService {
    static let shared = AuthService()

    private(set) var uid: String?
    private(set) var lastError: String?
    private(set) var isSigningIn = false

    private init() {}

    var isSignedIn: Bool { uid != nil }

    func signInAnonymouslyIfNeeded() async {
        guard FirebaseBootstrap.shared.isConfigured else { return }
        #if canImport(FirebaseAuth)
        if let current = Auth.auth().currentUser {
            uid = current.uid
            return
        }
        guard !isSigningIn else { return }
        isSigningIn = true
        defer { isSigningIn = false }
        do {
            let result = try await Auth.auth().signInAnonymously()
            uid = result.user.uid
            lastError = nil
        } catch {
            lastError = error.localizedDescription
        }
        #endif
    }
}
