import SwiftUI

/// Always-visible emergency call button. Iris is not an emergency service.
struct Call112Button: View {
    var compact = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        Button {
            if let url = URL(string: "tel://112") { openURL(url) }
        } label: {
            if compact {
                Label(L("call112.short"), systemImage: "phone.fill")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(IrisTheme.emergency)
            } else {
                Label(L("call112.long"), systemImage: "phone.fill")
            }
        }
        .modifier(Call112Style(compact: compact))
        .accessibilityLabel(L("call112.a11y"))
        .accessibilityHint(L("call112.hint"))
    }
}

private struct Call112Style: ViewModifier {
    let compact: Bool
    func body(content: Content) -> some View {
        if compact {
            content.buttonStyle(.plain)
        } else {
            content.buttonStyle(IrisPrimaryButtonStyle(tint: IrisTheme.emergency))
        }
    }
}

/// Toolbar item version for navigation bars.
struct Call112ToolbarItem: ToolbarContent {
    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) { Call112Button(compact: true) }
    }
}

#Preview {
    VStack(spacing: 20) {
        Call112Button()
        Call112Button(compact: true)
    }
    .padding()
}
