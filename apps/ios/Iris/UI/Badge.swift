import SwiftUI

/// Small capsule label.
struct Badge: View {
    let text: String
    var systemImage: String?
    var tint: Color = .secondary

    var body: some View {
        HStack(spacing: 4) {
            if let systemImage { Image(systemName: systemImage) }
            Text(text)
        }
        .font(.caption.weight(.semibold))
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .foregroundStyle(tint)
        .background(tint.opacity(0.14), in: Capsule())
        .accessibilityElement(children: .combine)
    }
}

/// "On-device" / "Cloud" badge shown next to every AI result.
struct SourceBadge: View {
    let source: AISource

    var body: some View {
        switch source {
        case .onDevice:
            Badge(text: L("badge.onDevice"), systemImage: "iphone", tint: IrisTheme.onDevice)
                .accessibilityLabel(L("badge.onDevice.a11y"))
        case .cloud:
            Badge(text: L("badge.cloud"), systemImage: "cloud.fill", tint: IrisTheme.cloud)
                .accessibilityLabel(L("badge.cloud.a11y"))
        }
    }
}

#Preview {
    VStack {
        SourceBadge(source: .onDevice)
        SourceBadge(source: .cloud)
        Badge(text: "S", systemImage: IrisTheme.stateSymbol("S"), tint: IrisTheme.stateColor("S"))
    }
}
