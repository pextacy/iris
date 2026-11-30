import SwiftUI

/// Shown at the top of every tab while offline. Offline is a supported mode, so the tone is calm.
struct OfflineBanner: View {
    @Environment(NetworkMonitor.self) private var network

    var body: some View {
        if !network.isOnline {
            HStack(spacing: 8) {
                Image(systemName: "wifi.slash")
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("offline.title")).font(.subheadline.weight(.semibold))
                    Text(L("offline.body")).font(.caption)
                }
                Spacer(minLength: 0)
            }
            .foregroundStyle(IrisTheme.offline)
            .padding(.horizontal, IrisTheme.padding)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity)
            .background(.thinMaterial)
            .accessibilityElement(children: .combine)
            .transition(.move(edge: .top).combined(with: .opacity))
        }
    }
}

/// Inline notice for cloud-only features when the cloud cannot be reached.
struct CloudUnavailableNotice: View {
    @Environment(AIService.self) private var ai

    var body: some View {
        if !ai.cloud.isAvailable {
            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("cloud.unavailable.title")).font(.subheadline.weight(.semibold))
                    Text(Self.reason(ai.cloud)).font(.caption).foregroundStyle(.secondary)
                }
            } icon: {
                Image(systemName: "icloud.slash")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
    }

    static func reason(_ cloud: CloudAvailability) -> String {
        switch cloud {
        case .available: return L("cloud.available")
        case .notConfigured: return L("cloud.reason.notConfigured")
        case .offline: return L("cloud.reason.offline")
        case .disabledByUser: return L("cloud.reason.disabled")
        }
    }
}
