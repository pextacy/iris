import SwiftUI
import UIKit
import UniformTypeIdentifiers
import IrisCore

/// Principal class of the IrisShare extension (NSExtensionPrincipalClass in project.yml).
///
/// Collects the shared text, shows what the deterministic IrisCore codec finds in it, and only after the user
/// taps "Add to board" writes it to the App Group `SharedInbox`. The text is DATA: no model ever reads it,
/// nothing is sent anywhere, and the app merges it into the board when it next becomes active.
final class ShareViewController: UIViewController {
    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        model.onFinish = { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil)
        }
        model.onCancel = { [weak self] in
            self?.extensionContext?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
        }

        let host = UIHostingController(rootView: ShareView(model: model))
        addChild(host)
        host.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        host.didMove(toParent: self)

        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        Task { @MainActor in
            let text = await Self.collectText(from: items)
            model.load(text: text)
        }
    }

    /// Every text piece the share carried (message body, attributed text, URLs), joined without repeats.
    @MainActor
    private static func collectText(from items: [NSExtensionItem]) async -> String {
        var pieces: [String] = []
        for item in items {
            if let attributed = item.attributedContentText?.string { pieces.append(attributed) }
            for provider in item.attachments ?? [] {
                if let s = await loadString(provider) { pieces.append(s) }
            }
        }
        return SharedTextPreview.combine(pieces)
    }

    private static func loadString(_ provider: NSItemProvider) async -> String? {
        let types: [UTType] = [.plainText, .text, .url]
        guard let type = types.first(where: { provider.hasItemConformingToTypeIdentifier($0.identifier) }) else {
            return nil
        }
        return await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { value, _ in
                let s: String?
                switch value {
                case let v as String: s = v
                case let v as NSAttributedString: s = v.string
                case let v as URL: s = v.isFileURL ? (try? String(contentsOf: v, encoding: .utf8)) : v.absoluteString
                case let v as Data: s = String(data: v, encoding: .utf8)
                default: s = nil
                }
                continuation.resume(returning: s)
            }
        }
    }
}

/// State of the share sheet.
@MainActor
@Observable
final class ShareModel {
    enum Phase: Equatable {
        case loading
        case ready
        case saved
    }

    private(set) var phase: Phase = .loading
    private(set) var text = ""
    private(set) var preview: SharedTextPreview?
    private(set) var errorMessage: String?
    private(set) var copied = false

    let inbox: SharedInbox
    let lang: Lang

    @ObservationIgnored var onFinish: () -> Void = {}
    @ObservationIgnored var onCancel: () -> Void = {}

    init(inbox: SharedInbox = .standard) {
        self.inbox = inbox
        let preferred = Bundle.main.preferredLocalizations.first ?? Locale.current.language.languageCode?.identifier ?? "en"
        lang = preferred.hasPrefix("tr") ? .tr : .en
    }

    func load(text: String) {
        self.text = text
        preview = text.isEmpty ? nil : SharedTextPreview(text: text, lang: lang)
        phase = .ready
    }

    var canAdd: Bool { inbox.isAvailable && (preview?.hasContent ?? false) }

    /// Writes the text to the shared inbox. Only after the user tapped "Add to board".
    func add() {
        do {
            try inbox.enqueue(text)
            phase = .saved
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(900))
                onFinish()
            }
        } catch SharedInbox.InboxError.unavailable {
            errorMessage = S("share.error.unavailable")
        } catch SharedInbox.InboxError.emptyText {
            errorMessage = S("share.empty")
        } catch {
            errorMessage = S("share.error.write")
        }
    }

    /// Fallback when the App Group is missing (e.g. a Debug build): copy and paste on the board instead.
    func copyText() {
        UIPasteboard.general.string = text
        copied = true
    }
}

/// Looks up a string from the extension's Localizable.strings.
func S(_ key: String) -> String {
    NSLocalizedString(key, tableName: nil, bundle: .main, comment: "")
}

struct ShareView: View {
    @Bindable var model: ShareModel

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(S("share.title"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(S("share.cancel")) { model.onCancel() }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(S("share.add")) { model.add() }
                            .disabled(!model.canAdd || model.phase != .ready)
                    }
                }
        }
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        case .saved:
            ContentUnavailableView(S("share.saved.title"), systemImage: "checkmark.circle.fill",
                                   description: Text(S("share.saved.body")))
        case .ready:
            List {
                if let preview = model.preview, preview.hasContent {
                    if !preview.rows.isEmpty {
                        Section(S("share.section.statuses")) {
                            ForEach(preview.rows) { row in
                                Label {
                                    Text(row.line)
                                } icon: {
                                    Image(systemName: symbol(for: row.state)).foregroundStyle(color(for: row.state))
                                }
                            }
                        }
                    }
                    if !preview.invalid.isEmpty {
                        Section {
                            ForEach(preview.invalid) { item in
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(item.snippet).font(.callout.monospaced())
                                    Text(item.reason).font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        } header: {
                            Text(S("share.section.invalid"))
                        } footer: {
                            Text(S("share.section.invalid.footer"))
                        }
                    }
                } else {
                    Section {
                        Text(S("share.none")).foregroundStyle(.secondary)
                    }
                }

                if !model.inbox.isAvailable {
                    Section {
                        Text(S("share.error.unavailable"))
                        Button(model.copied ? S("share.copied") : S("share.copy")) { model.copyText() }
                            .disabled(model.text.isEmpty)
                    }
                }
                if let error = model.errorMessage {
                    Section { Text(error).foregroundStyle(.red) }
                }
                Section {
                    Text(S("share.privacy")).font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
    }

    private func symbol(for state: StatusState) -> String {
        switch state {
        case .safe: return "checkmark.shield.fill"
        case .needHelp: return "exclamationmark.triangle.fill"
        case .trapped: return "exclamationmark.octagon.fill"
        case .injured: return "cross.case.fill"
        case .unknown: return "questionmark.circle.fill"
        }
    }

    private func color(for state: StatusState) -> Color {
        switch state {
        case .safe: return .green
        case .needHelp: return .orange
        case .trapped, .injured: return .red
        case .unknown: return .secondary
        }
    }
}
