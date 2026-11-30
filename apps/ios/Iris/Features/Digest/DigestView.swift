import IrisCore
import SwiftUI
import UIKit

/// Announcement digest + translation. Online features (prefer in-cloud, on-device fallback); offline the
/// AI actions are disabled with a clear message, while links in the pasted text are still listed locally.
/// Gated by Remote Config `feature_digest` / `feature_translate`.
struct DigestView: View {
    @Environment(AIService.self) private var ai
    @Environment(NetworkMonitor.self) private var network
    @Environment(RemoteConfigService.self) private var remoteConfig

    @State private var model = DigestModel()
    @FocusState private var focused: Bool

    static let table = "FeatureDigest"
    private func T(_ key: String) -> String { L(key, table: Self.table) }

    private var online: Bool { network.isOnline }
    private var canRunAI: Bool { online && ai.isAnyAvailable }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: IrisTheme.spacing) {
                if remoteConfig.featureDigest {
                    Text(T("intro"))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    availabilityCard
                    inputCard
                    if let failure = model.failure { failureCard(failure) }
                    if let result = model.result {
                        resultCard(result)
                        linksCard(result.links, header: T("links.header"))
                        if remoteConfig.featureTranslate { translateCard }
                    } else {
                        linksCard(model.localLinks, header: T("links.found.header"))
                    }
                    Text(T("disclaimer"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    IrisCard {
                        Label(T("disabled.title"), systemImage: "newspaper")
                            .font(.headline)
                            .accessibilityAddTraits(.isHeader)
                        Text(T("disabled.body"))
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .padding(IrisTheme.padding)
        }
        .background(IrisTheme.background)
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle(T("title"))
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button(T("action.done")) { focused = false }
            }
        }
        .onChange(of: model.result) { _, result in
            if let result { announce(String(format: T("a11y.ready"), result.parsed.lines.count)) }
        }
        .onChange(of: model.failure) { _, failure in
            if let failure { announce(failureText(failure)) }
        }
        .onChange(of: model.translation) { _, translation in
            if translation != nil { announce(T("a11y.translated")) }
        }
        .onChange(of: model.translateFailure) { _, failure in
            if let failure { announce(failureText(failure)) }
        }
    }

    // MARK: Availability

    @ViewBuilder private var availabilityCard: some View {
        if !online {
            IrisCard {
                Label(T("offline.title"), systemImage: "wifi.slash")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(IrisTheme.offline)
                Text(T("offline.body"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
        } else if !ai.cloud.isAvailable {
            IrisCard {
                CloudUnavailableNotice()
                Text(ai.onDevice.isAvailable ? T("cloud.fallback.onDevice") : T("cloud.fallback.none"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: Input

    private var inputCard: some View {
        @Bindable var model = model
        return IrisCard {
            Text(T("input.header"))
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            TextEditor(text: $model.announcement)
                .focused($focused)
                .frame(minHeight: 140)
                .scrollContentBackground(.hidden)
                .padding(6)
                .background(IrisTheme.background, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .accessibilityLabel(T("input.a11y"))
                .overlay(alignment: .topLeading) {
                    if model.announcement.isEmpty {
                        Text(T("input.placeholder"))
                            .foregroundStyle(.tertiary)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 14)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                }
            Text(model.isTooLong
                 ? String(format: T("input.tooLong"), model.announcement.count, Digest.maxAnnouncementChars)
                 : String(format: T("input.count"), model.announcement.count))
                .font(.caption)
                .foregroundStyle(model.isTooLong ? IrisTheme.offline : .secondary)

            TextField(T("source.placeholder"), text: $model.source)
                .textFieldStyle(.roundedBorder)
                .autocorrectionDisabled()
                .focused($focused)
                .accessibilityLabel(T("source.label"))
                .onChange(of: model.source) { _, value in
                    if value.count > Digest.maxSourceChars { model.source = String(value.prefix(Digest.maxSourceChars)) }
                }

            HStack {
                Text(T("lang.label")).font(.subheadline)
                Spacer()
                Picker(T("lang.label"), selection: $model.outLang) {
                    Text("Türkçe").tag(Lang.tr)
                    Text("English").tag(Lang.en)
                }
                .pickerStyle(.segmented)
                .frame(maxWidth: 200)
                .accessibilityLabel(T("lang.label"))
            }

            Button {
                focused = false
                Task { await model.summarise(online: online) }
            } label: {
                if model.summarising {
                    HStack(spacing: 8) {
                        ProgressView().tint(.white)
                        Text(T("action.summarising"))
                    }
                } else {
                    Label(T("action.summarise"), systemImage: "text.badge.star")
                }
            }
            .buttonStyle(.irisPrimary)
            .disabled(!canRunAI || !model.canSummarise)
            .accessibilityHint(canRunAI ? T("action.summarise.hint") : T("offline.body"))

            if !model.announcement.isEmpty || model.result != nil {
                Button(role: .destructive) {
                    model.clear()
                } label: {
                    Text(T("action.clear")).frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderless)
                .font(.subheadline)
            }
        }
    }

    // MARK: Result

    private func resultCard(_ result: DigestModel.DigestResult) -> some View {
        IrisCard {
            HStack(alignment: .firstTextBaseline) {
                Text(T("result.header"))
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                SourceBadge(source: result.source)
            }
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(result.parsed.lines.enumerated()), id: \.offset) { index, line in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("\(index + 1).").font(.body.monospacedDigit().weight(.semibold))
                            Text(line.text)
                                .font(.body)
                                .fixedSize(horizontal: false, vertical: true)
                                .textSelection(.enabled)
                        }
                        if !line.isVerified {
                            Label(String(format: T("line.unverified"), line.unknownNumbers.joined(separator: ", ")),
                                  systemImage: "exclamationmark.triangle")
                                .font(.caption)
                                .foregroundStyle(IrisTheme.offline)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            if result.parsed.droppedLinks > 0 {
                Text(String(format: T("links.dropped"), result.parsed.droppedLinks))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Text(T("result.note"))
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Button {
                UIPasteboard.general.string = result.text
                announce(T("a11y.copied"))
            } label: {
                Label(T("action.copy"), systemImage: "doc.on.doc")
                    .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
            }
            .buttonStyle(.bordered)
        }
    }

    private func linksCard(_ links: [Digest.Link], header: String) -> some View {
        IrisCard {
            Text(header)
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            if links.isEmpty {
                Text(T("links.none"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                ForEach(links, id: \.href) { link in
                    if let url = URL(string: link.href) {
                        Link(destination: url) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(link.text)
                                    .font(.subheadline)
                                    .multilineTextAlignment(.leading)
                                    .lineLimit(3)
                                Text(String(format: T("links.host"), link.host))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize, alignment: .leading)
                        }
                        .environment(\.layoutDirection, .leftToRight)
                        .accessibilityHint(T("links.hint"))
                    }
                }
                Text(T("links.note"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: Translate

    private var translateCard: some View {
        @Bindable var model = model
        return IrisCard {
            Text(T("translate.header"))
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            Picker(T("translate.target"), selection: $model.targetCode) {
                ForEach(Translation.targets) { target in
                    Text(target.label).tag(target.code)
                }
            }
            .pickerStyle(.menu)
            .accessibilityLabel(T("translate.target"))

            Button {
                Task { await model.translate(online: online) }
            } label: {
                if model.translating {
                    HStack(spacing: 8) {
                        ProgressView()
                        Text(T("action.translating"))
                    }
                    .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
                } else {
                    Label(T("action.translate"), systemImage: "character.bubble")
                        .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
                }
            }
            .buttonStyle(.bordered)
            .disabled(!canRunAI || model.translating)
            .accessibilityHint(canRunAI ? "" : T("offline.body"))

            if let failure = model.translateFailure {
                Label(failureText(failure), systemImage: "exclamationmark.circle")
                    .font(.caption)
                    .foregroundStyle(IrisTheme.emergency)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if let translation = model.translation {
                HStack {
                    Text(translation.target.label).font(.subheadline.weight(.semibold))
                    Spacer()
                    SourceBadge(source: translation.source)
                }
                Text(translation.text)
                    .font(.body)
                    .frame(maxWidth: .infinity, alignment: translation.target.rtl ? .trailing : .leading)
                    .multilineTextAlignment(translation.target.rtl ? .trailing : .leading)
                    .environment(\.layoutDirection, translation.target.rtl ? .rightToLeft : .leftToRight)
                    .padding(10)
                    .background(IrisTheme.background, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .textSelection(.enabled)
                if !translation.missingCodes.isEmpty {
                    Label(String(format: T("translate.codesChanged"), translation.missingCodes.joined(separator: ", ")),
                          systemImage: "exclamationmark.triangle")
                        .font(.caption)
                        .foregroundStyle(IrisTheme.emergency)
                }
                Text(T("translate.note"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button {
                    UIPasteboard.general.string = translation.text
                    announce(T("a11y.copied"))
                } label: {
                    Label(T("action.copy"), systemImage: "doc.on.doc")
                        .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
                }
                .buttonStyle(.bordered)
            }
        }
    }

    // MARK: Failure

    private func failureCard(_ failure: DigestModel.Failure) -> some View {
        IrisCard {
            Label(failureText(failure), systemImage: "exclamationmark.circle")
                .font(.subheadline)
                .foregroundStyle(IrisTheme.emergency)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func failureText(_ failure: DigestModel.Failure) -> String {
        switch failure {
        case .noModel: return T("error.noModel")
        case .invalidOutput: return T("error.invalid")
        case .failed: return T("error.failed")
        case .offline: return T("offline.body")
        }
    }

    private func announce(_ text: String) {
        AccessibilityNotification.Announcement(text).post()
    }
}

#Preview {
    NavigationStack { DigestView() }
        .environment(NetworkMonitor.shared)
        .environment(AIService.shared)
        .environment(RemoteConfigService.shared)
}
