import SwiftUI

/// Iris design tokens. Calm, high-contrast, large touch targets.
enum IrisTheme {
    static let accent = Color("AccentColor")
    static let background = Color(uiColor: .systemGroupedBackground)
    static let card = Color(uiColor: .secondarySystemGroupedBackground)

    static let emergency = Color(red: 0.80, green: 0.14, blue: 0.16)
    static let onDevice = Color(red: 0.16, green: 0.55, blue: 0.36)
    static let cloud = Color(red: 0.22, green: 0.42, blue: 0.80)
    static let offline = Color(red: 0.55, green: 0.40, blue: 0.10)

    static let cornerRadius: CGFloat = 14
    static let spacing: CGFloat = 12
    static let padding: CGFloat = 16
    static let minTapSize: CGFloat = 48

    /// Colour for a status-code state letter: S safe, H help, T trapped, I injured, U unknown.
    static func stateColor(_ state: String) -> Color {
        switch state.uppercased() {
        case "S": return Color(red: 0.16, green: 0.55, blue: 0.36)
        case "H": return Color(red: 0.85, green: 0.50, blue: 0.10)
        case "T": return emergency
        case "I": return Color(red: 0.75, green: 0.22, blue: 0.45)
        default: return .secondary
        }
    }

    /// SF Symbol for a status-code state letter.
    static func stateSymbol(_ state: String) -> String {
        switch state.uppercased() {
        case "S": return "checkmark.shield.fill"
        case "H": return "hand.raised.fill"
        case "T": return "exclamationmark.triangle.fill"
        case "I": return "cross.case.fill"
        default: return "questionmark.circle.fill"
        }
    }
}

/// Card container used across features.
struct IrisCard<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: IrisTheme.spacing) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(IrisTheme.padding)
            .background(IrisTheme.card, in: RoundedRectangle(cornerRadius: IrisTheme.cornerRadius, style: .continuous))
    }
}

/// Full-width prominent button style.
struct IrisPrimaryButtonStyle: ButtonStyle {
    var tint: Color = IrisTheme.accent
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
            .padding(.horizontal, IrisTheme.padding)
            .foregroundStyle(.white)
            .background(tint.opacity(isEnabled ? (configuration.isPressed ? 0.8 : 1) : 0.4),
                        in: RoundedRectangle(cornerRadius: IrisTheme.cornerRadius, style: .continuous))
    }
}

extension ButtonStyle where Self == IrisPrimaryButtonStyle {
    static var irisPrimary: IrisPrimaryButtonStyle { IrisPrimaryButtonStyle() }
}

/// Looks up a localized string. `table` is e.g. "FeatureComposer" for Feature<Name>.strings.
func L(_ key: String, table: String? = nil) -> String {
    NSLocalizedString(key, tableName: table, bundle: .main, comment: "")
}
