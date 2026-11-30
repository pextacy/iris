import Foundation
#if canImport(FirebaseFirestore)
import FirebaseFirestore
#endif

/// Firestore with on-device persistent cache (the family board keeps working offline).
/// `db` is nil when Firebase is not configured; callers must treat that as "cloud unavailable".
@MainActor
final class FirestoreService {
    static let shared = FirestoreService()

    private var configured = false

    private init() {}

    /// Sets persistence settings before first use. Called from `AppModel.start()`.
    func configure() {
        guard !configured, FirebaseBootstrap.shared.isConfigured else { return }
        configured = true
        #if canImport(FirebaseFirestore)
        let settings = FirestoreSettings()
        settings.cacheSettings = PersistentCacheSettings(sizeBytes: NSNumber(value: 100 * 1024 * 1024))
        Firestore.firestore().settings = settings
        #endif
    }

    #if canImport(FirebaseFirestore)
    /// The configured Firestore instance, or nil if Firebase is unavailable.
    var db: Firestore? {
        guard FirebaseBootstrap.shared.isConfigured else { return nil }
        configure()
        return Firestore.firestore()
    }
    #endif
}
