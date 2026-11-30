import Foundation
import Observation
#if canImport(FirebaseCore)
import FirebaseCore
#endif
#if canImport(FirebaseAppCheck)
import FirebaseAppCheck
#endif

/// Configures Firebase only if the owner bundled `GoogleService-Info.plist`.
/// Without it, every cloud feature reports "cloud unavailable" and offline features keep working.
///
/// App Check:
/// - Debug builds, or any build where the user saved a debug token in Settings: `AppCheckDebugProviderFactory`.
///   The token typed in Settings is handed to the debug provider through the `FIRAAppCheckDebugToken`
///   environment variable, set in-process before `FirebaseApp.configure()` (AppCheckCore reads it when the
///   provider is created; it takes priority over the SDK's locally generated token). Changing it needs a restart.
///   Without a user token, debug builds use the SDK-generated token printed in the Xcode console
///   (or, on the Simulator, one provisioned with `firebase appcheck:debugtokens:create`).
/// - Otherwise: App Attest, falling back to DeviceCheck on devices without App Attest.
@MainActor
@Observable
final class FirebaseBootstrap {
    static let shared = FirebaseBootstrap()

    enum AppCheckMode: String, Sendable {
        case none
        case debug
        case appAttest
    }

    /// Environment variable read by the App Check debug provider (AppCheckCore).
    static let debugTokenKey = "FIRAAppCheckDebugToken"
    /// Iris's own copy of the user-entered token (so we can tell "user token" from "SDK-generated").
    static let userDebugTokenKey = "iris.appcheck.userDebugToken"

    private(set) var isConfigured = false
    private(set) var appCheckMode: AppCheckMode = .none
    private(set) var hasGoogleServiceInfo = false
    /// True if the debug token in Settings changed since launch (restart needed).
    private(set) var debugTokenChangedSinceLaunch = false
    private(set) var configureError: String?

    private init() {
        hasGoogleServiceInfo = Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil
    }

    /// The App Check debug token typed by the user in Settings, if any. Never committed or logged.
    var userDebugToken: String? {
        let value = UserDefaults.standard.string(forKey: Self.userDebugTokenKey)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return (value?.isEmpty ?? true) ? nil : value
    }

    func setUserDebugToken(_ token: String?) {
        let trimmed = token?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let defaults = UserDefaults.standard
        if trimmed.isEmpty {
            defaults.removeObject(forKey: Self.userDebugTokenKey)
        } else {
            defaults.set(trimmed, forKey: Self.userDebugTokenKey)
        }
        debugTokenChangedSinceLaunch = true
    }

    /// Call once, as early as possible (from `IrisApp.init`). Safe to call more than once.
    func configureIfPossible() {
        guard !isConfigured else { return }
        guard hasGoogleServiceInfo else {
            configureError = "GoogleService-Info.plist not bundled"
            return
        }
        #if canImport(FirebaseCore)
        installAppCheck()
        FirebaseApp.configure()
        isConfigured = FirebaseApp.app() != nil
        if !isConfigured { configureError = "FirebaseApp.configure() failed" }
        #else
        configureError = "Firebase SDK not linked"
        #endif
    }

    private func installAppCheck() {
        #if canImport(FirebaseAppCheck)
        var useDebug = false
        #if DEBUG
        useDebug = true
        #endif
        if let token = userDebugToken {
            useDebug = true
            // Read by AppCheckCoreDebugProvider from ProcessInfo.environment when it is created.
            setenv(Self.debugTokenKey, token, 1)
        }
        if useDebug {
            AppCheck.setAppCheckProviderFactory(AppCheckDebugProviderFactory())
            appCheckMode = .debug
        } else {
            AppCheck.setAppCheckProviderFactory(IrisAppCheckProviderFactory())
            appCheckMode = .appAttest
        }
        #endif
    }
}

#if canImport(FirebaseAppCheck)
/// Production App Check: App Attest where supported, DeviceCheck otherwise.
final class IrisAppCheckProviderFactory: NSObject, AppCheckProviderFactory {
    func createProvider(with app: FirebaseApp) -> AppCheckProvider? {
        if let attest = AppAttestProvider(app: app) {
            return attest
        }
        return DeviceCheckProvider(app: app)
    }
}
#endif
