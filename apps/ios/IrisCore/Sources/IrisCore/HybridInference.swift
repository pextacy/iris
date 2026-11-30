import Foundation

/// Pure helpers for the Firebase AI Logic hybrid session on iOS (Apple Foundation Models + Gemini).
public enum HybridInference {
    /// Which side answered, from the response's `modelVersion` (Firebase AI Logic reports the model that served
    /// the request there). A Gemini model version names the cloud model; anything else is the on-device model.
    /// Blank or unknown versions count as on-device only when the on-device model was the only one in the session.
    public static func servedByCloud(modelVersion: String?, cloudModel: String, cloudInSession: Bool, onDeviceInSession: Bool) -> Bool {
        if !onDeviceInSession { return cloudInSession }
        if !cloudInSession { return false }
        let v = (modelVersion ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if v.isEmpty { return false }
        let cloud = cloudModel.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !cloud.isEmpty && (v == cloud || v.hasPrefix(cloud) || v.hasSuffix("/" + cloud)) { return true }
        return v.contains("gemini")
    }

    public enum Side: String, Equatable, Sendable { case onDevice, cloud }

    /// The models to put in one session, in order, for a routing preference and what is available.
    /// Returns an empty list when nothing can run (callers then use deterministic fallbacks).
    public static func order(preferOnDevice: Bool, allowOnDevice: Bool, allowCloud: Bool,
                             onDeviceAvailable: Bool, cloudAvailable: Bool) -> [Side] {
        var sides: [Side] = preferOnDevice ? [.onDevice, .cloud] : [.cloud, .onDevice]
        sides.removeAll { side in
            switch side {
            case .onDevice: return !(allowOnDevice && onDeviceAvailable)
            case .cloud: return !(allowCloud && cloudAvailable)
            }
        }
        return sides
    }
}
