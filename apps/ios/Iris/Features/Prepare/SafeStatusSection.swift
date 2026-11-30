import SwiftUI
import IrisCore

private let T = "FeaturePrepare"
private func P(_ key: String) -> String { L(key, table: T) }
private func P(_ key: String, _ args: CVarArg...) -> String { String(format: L(key, table: T), arguments: args) }

/// Ready-made "I'm safe" SMS to the household's out-of-area contact (parity with Android `SafeMessageCard`
/// and web Prepare > Share). The code is built by IrisCore with state S; the time is re-read when the user
/// taps, so the code is current. Location is never added. Iris only pre-fills the system composer.
struct SafeStatusSection: View {
    let plan: HouseholdPlan

    @Environment(\.openURL) private var openURL
    @State private var name = ""
    @State private var people: Int?
    @State private var didPickDefaultName = false
    @State private var composeBody: String?
    @State private var message: String?

    private var lang: Lang { BundledResources.currentLanguage == "tr" ? .tr : .en }

    private var nameOptions: [String] {
        var seen = Set<String>()
        return plan.members
            .map { $0.name.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    /// Digits and a leading "+" only, as the SMS composer expects.
    private var phone: String {
        plan.outOfArea.phone.filter { $0.isNumber || $0 == "+" }
    }

    private var preview: SafeStatus.Built? {
        try? SafeStatus.build(name: name, people: people, lang: lang).get()
    }

    var body: some View {
        Section {
            Text(P("safe.intro"))
                .font(.subheadline)
                .foregroundStyle(.secondary)

            if !nameOptions.isEmpty {
                Picker(P("safe.member"), selection: $name) {
                    ForEach(nameOptions, id: \.self) { Text(verbatim: $0).tag($0) }
                    if !nameOptions.contains(name) { Text(verbatim: name.isEmpty ? "—" : name).tag(name) }
                }
            }

            VStack(alignment: .leading, spacing: 4) {
                TextField(P("safe.name"), text: $name)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .onChange(of: name) { _, new in
                        if new.count > 40 { name = String(new.prefix(40)) }
                    }
                Text(P("safe.name.hint"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Picker(P("safe.people"), selection: $people) {
                Text(P("safe.people.none")).tag(Int?.none)
                ForEach(0...9, id: \.self) { n in Text(verbatim: "\(n)").tag(Int?.some(n)) }
            }

            if let preview {
                VStack(alignment: .leading, spacing: 4) {
                    Text(P("safe.preview")).font(.caption).foregroundStyle(.secondary)
                    Text(verbatim: preview.body)
                        .font(.system(.footnote, design: .monospaced))
                        .textSelection(.enabled)
                }
                .accessibilityElement(children: .combine)
            }

            if phone.isEmpty {
                Text(P("safe.noContact"))
                    .font(.footnote)
                    .foregroundStyle(.red)
            } else {
                let to = [plan.outOfArea.name, plan.outOfArea.phone]
                    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                    .filter { !$0.isEmpty }
                    .joined(separator: " · ")
                Text(P("safe.to", to)).font(.footnote)
            }

            Button(action: open) {
                Label(P("safe.open"), systemImage: "message.fill")
            }
            .buttonStyle(.irisPrimary)
            .disabled(phone.isEmpty || preview == nil)

            if let message {
                Text(message).font(.footnote).foregroundStyle(.red)
            }
        } header: {
            Text(P("safe.title"))
        } footer: {
            Text(P("safe.note"))
        }
        .onAppear {
            if !didPickDefaultName, name.isEmpty, let first = nameOptions.first { name = first }
            didPickDefaultName = true
        }
        .sheet(isPresented: Binding(get: { composeBody != nil }, set: { if !$0 { composeBody = nil } })) {
            if let body = composeBody {
                MessageComposeView(body: body, recipients: [phone]) { _ in composeBody = nil }
                    .ignoresSafeArea()
            }
        }
    }

    private func open() {
        message = nil
        // Rebuilt at tap so the code carries the current time.
        guard let built = try? SafeStatus.build(name: name, people: people, lang: lang, now: Date()).get() else { return }
        if MessageComposeView.canSendText {
            composeBody = built.body
            return
        }
        guard let url = Self.smsURL(phone: phone, body: built.body) else {
            message = P("safe.noApp")
            return
        }
        openURL(url) { accepted in
            if !accepted {
                UIPasteboard.general.string = built.body
                message = P("safe.noApp")
            }
        }
    }

    /// `sms:<phone>&body=...` (iOS form) with the body percent-encoded.
    static func smsURL(phone: String, body: String) -> URL? {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+?#")
        guard let encoded = body.addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
        return URL(string: "sms:\(phone)&body=\(encoded)")
    }
}
