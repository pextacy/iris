import SwiftUI
import UIKit
import IrisCore

/// Settings: AI status (on-device / cloud), cloud fallback toggle, Firebase status,
/// App Check debug token (entered at runtime, never committed), guide packs, language, safety notice.
struct SettingsView: View {
    @Environment(AIService.self) private var ai
    @Environment(FirebaseBootstrap.self) private var firebase
    @Environment(RemoteConfigService.self) private var remoteConfig
    @Environment(NetworkMonitor.self) private var network
    @Environment(\.openURL) private var openURL

    @State private var tokenDraft = ""
    @State private var showToken = false
    @State private var tokenSaved = false
    @State private var prompts = PromptProvider.shared

    var body: some View {
        @Bindable var ai = ai
        Form {
            aiSection(allowCloud: $ai.allowCloud)
            cloudSection
            appCheckSection
            guidesSection
            languageSection
            safetySection
            aboutSection
        }
        .navigationTitle(L("tab.settings"))
        .onAppear {
            tokenDraft = firebase.userDebugToken ?? ""
            ai.refreshAvailability()
        }
        .refreshable { ai.refreshAvailability() }
    }

    // MARK: AI

    private func aiSection(allowCloud: Binding<Bool>) -> some View {
        Section {
            statusRow(
                title: L("settings.ai.onDevice"),
                value: Self.onDeviceText(ai.onDevice),
                ok: ai.onDevice.isAvailable,
                symbol: "iphone"
            )
            if ai.onDevice.isAvailable {
                LabeledContent(L("settings.ai.turkish"), value: ai.onDeviceSupportsTurkish ? L("common.yes") : L("common.no"))
            }
            if ai.onDevice == .appleIntelligenceNotEnabled {
                Button(L("settings.ai.openSettings")) { openSystemSettings() }
            }
            statusRow(
                title: L("settings.ai.cloud"),
                value: CloudUnavailableNotice.reason(ai.cloud),
                ok: ai.cloud.isAvailable,
                symbol: "cloud"
            )
            Toggle(L("settings.ai.allowCloud"), isOn: allowCloud)
        } header: {
            Text(L("settings.ai.header"))
        } footer: {
            Text(L("settings.ai.footer"))
        }
    }

    // MARK: Firebase / cloud

    private var cloudSection: some View {
        Section {
            statusRow(
                title: L("settings.firebase.config"),
                value: firebase.isConfigured ? L("settings.firebase.configured") : L("settings.firebase.notConfigured"),
                ok: firebase.isConfigured,
                symbol: "flame"
            )
            if firebase.isConfigured {
                LabeledContent(L("settings.firebase.auth")) {
                    if let uid = AuthService.shared.uid {
                        Text(L("settings.firebase.anonymous") + " · " + String(uid.prefix(6)) + "…")
                            .font(.footnote.monospaced())
                    } else {
                        Text(network.isOnline ? L("settings.firebase.signingIn") : L("settings.firebase.notSignedIn"))
                            .foregroundStyle(.secondary)
                    }
                }
                LabeledContent(L("settings.firebase.remoteConfig"), value: remoteConfigText)
                LabeledContent(L("settings.firebase.cloudModel"), value: remoteConfig.cloudModel)
            }
            promptsRow
        } header: {
            Text(L("settings.firebase.header"))
        } footer: {
            if !firebase.isConfigured {
                Text(L("settings.firebase.notConfiguredFooter"))
            }
        }
    }

    /// Active prompt templates version and where they come from (bundled spec/prompts or Remote Config).
    private var promptsRow: some View {
        let _ = remoteConfig.revision
        let status = prompts.status
        let origin = status.origin == .remote ? L("settings.prompts.remote") : L("settings.prompts.bundled")
        return LabeledContent(L("settings.prompts.title"), value: status.activeVersion + " · " + origin)
            .task(id: remoteConfig.revision) { prompts.refreshStatus() }
    }

    private var remoteConfigText: String {
        switch remoteConfig.state {
        case .defaultsOnly: return L("settings.rc.defaults")
        case .fetching: return L("settings.rc.fetching")
        case .fetched(let date): return date.formatted(date: .omitted, time: .shortened)
        case .failed: return L("settings.rc.failed")
        }
    }

    // MARK: App Check

    private var appCheckSection: some View {
        Section {
            LabeledContent(L("settings.appcheck.mode"), value: appCheckModeText)
            HStack {
                Group {
                    if showToken {
                        TextField(L("settings.appcheck.placeholder"), text: $tokenDraft)
                    } else {
                        SecureField(L("settings.appcheck.placeholder"), text: $tokenDraft)
                    }
                }
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.footnote.monospaced())
                Button {
                    showToken.toggle()
                } label: {
                    Image(systemName: showToken ? "eye.slash" : "eye")
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(showToken ? L("settings.appcheck.hide") : L("settings.appcheck.show"))
            }
            Button(L("settings.appcheck.save")) {
                firebase.setUserDebugToken(tokenDraft)
                tokenSaved = true
            }
            .disabled(tokenDraft.trimmingCharacters(in: .whitespaces).isEmpty)
            if firebase.userDebugToken != nil {
                Button(L("settings.appcheck.clear"), role: .destructive) {
                    tokenDraft = ""
                    firebase.setUserDebugToken(nil)
                    tokenSaved = true
                }
            }
            if tokenSaved || firebase.debugTokenChangedSinceLaunch {
                Label(L("settings.appcheck.restart"), systemImage: "arrow.clockwise")
                    .foregroundStyle(IrisTheme.offline)
                    .font(.footnote)
            }
        } header: {
            Text(L("settings.appcheck.header"))
        } footer: {
            Text(L("settings.appcheck.footer"))
        }
    }

    private var appCheckModeText: String {
        switch firebase.appCheckMode {
        case .none: return L("settings.appcheck.mode.none")
        case .debug: return L("settings.appcheck.mode.debug")
        case .appAttest: return L("settings.appcheck.mode.attest")
        }
    }

    // MARK: Guides

    private var guidesSection: some View {
        Section {
            ForEach(BundledResources.languages, id: \.self) { lang in
                if let info = BundledResources.guidePackInfo(lang: lang) {
                    NavigationLink {
                        GuideSourcesView(info: info)
                    } label: {
                        LabeledContent(L("settings.guides.lang.\(lang)"), value: info.version)
                    }
                } else {
                    LabeledContent(L("settings.guides.lang.\(lang)"), value: L("settings.guides.missing"))
                }
            }
            LabeledContent(L("settings.guides.remoteVersion"), value: remoteConfig.guidesVersion)
            if case let .differs(bundled, latest) = guidesVersionStatus {
                Label(String(format: L("settings.guides.differs"), bundled, latest), systemImage: "info.circle")
                    .font(.footnote)
                    .foregroundStyle(IrisTheme.offline)
            }
        } header: {
            Text(L("settings.guides.header"))
        } footer: {
            Text(L("settings.guides.footer"))
        }
    }

    /// Remote Config guides_version vs the bundled packs (non-blocking notice).
    private var guidesVersionStatus: GuidesVersionStatus {
        GuidesVersionCheck.compareAll(
            bundled: BundledResources.languages.map { BundledResources.guidePackInfo(lang: $0)?.version },
            remote: remoteConfig.guidesVersion
        )
    }

    // MARK: Language

    private var languageSection: some View {
        Section {
            LabeledContent(L("settings.language.current"), value: L("settings.language.name"))
            Button(L("settings.language.change")) { openSystemSettings() }
        } header: {
            Text(L("settings.language.header"))
        } footer: {
            Text(L("settings.language.footer"))
        }
    }

    // MARK: Safety / about

    private var safetySection: some View {
        Section {
            Text(L("settings.safety.body"))
                .font(.callout)
            Call112Button()
                .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
        } header: {
            Text(L("settings.safety.header"))
        }
    }

    private var aboutSection: some View {
        Section {
            LabeledContent(L("settings.about.version"), value: Self.appVersion)
            Text(L("settings.about.privacy"))
                .font(.footnote)
                .foregroundStyle(.secondary)
        } header: {
            Text(L("settings.about.header"))
        }
    }

    // MARK: Helpers

    private func statusRow(title: String, value: String, ok: Bool, symbol: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Label(title, systemImage: symbol)
            Spacer()
            HStack(spacing: 4) {
                Image(systemName: ok ? "checkmark.circle.fill" : "minus.circle")
                    .foregroundStyle(ok ? IrisTheme.onDevice : .secondary)
                    .accessibilityHidden(true)
                Text(value)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.trailing)
            }
            .font(.footnote)
        }
        .accessibilityElement(children: .combine)
    }

    private func openSystemSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }

    static func onDeviceText(_ availability: OnDeviceAvailability) -> String {
        switch availability {
        case .available: return L("settings.ai.od.available")
        case .deviceNotEligible: return L("settings.ai.od.notEligible")
        case .appleIntelligenceNotEnabled: return L("settings.ai.od.notEnabled")
        case .modelNotReady: return L("settings.ai.od.notReady")
        case .unsupported: return L("settings.ai.od.unsupported")
        case .other: return L("settings.ai.od.unavailable")
        }
    }

    static var appVersion: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "?"
        let build = info?["CFBundleVersion"] as? String ?? "?"
        return "\(version) (\(build))"
    }
}

/// Lists the public documents a guide pack quotes, with publisher, date, licence and link.
private struct GuideSourcesView: View {
    let info: BundledResources.GuidePackInfo

    var body: some View {
        List(info.sources) { source in
            VStack(alignment: .leading, spacing: 4) {
                Text(source.title).font(.headline)
                Text(source.publisher).font(.subheadline)
                Text(source.date + " · " + source.licence)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                if let url = URL(string: source.url) {
                    Link(source.url, destination: url)
                        .font(.caption)
                        .lineLimit(1)
                }
            }
            .padding(.vertical, 4)
        }
        .navigationTitle(L("settings.guides.sources"))
        .safeAreaInset(edge: .bottom) {
            Text(L("settings.guides.noAffiliation"))
                .font(.caption)
                .foregroundStyle(.secondary)
                .padding()
                .frame(maxWidth: .infinity)
                .background(.bar)
        }
    }
}

#Preview {
    NavigationStack { SettingsView() }
        .environment(AIService.shared)
        .environment(FirebaseBootstrap.shared)
        .environment(RemoteConfigService.shared)
        .environment(NetworkMonitor.shared)
}
