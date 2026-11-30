import IrisCore
import MessageUI
import SwiftUI
import UIKit

/// Safe-status composer. Voice or text -> structured status (AI prefers on-device, validated by
/// IrisCore) -> the user reviews every field -> one-SMS code + human line -> the system SMS composer.
/// Iris never sends anything itself. RootView provides the NavigationStack, offline banner and 112 button.
struct ComposerView: View {
    @Environment(AIService.self) private var ai
    @Environment(NetworkMonitor.self) private var network
    @Environment(RemoteConfigService.self) private var remoteConfig
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    @State private var model = ComposerModel()
    @State private var speech = SpeechRecorder()
    @State private var showMessageCompose = false
    @State private var toast: String?
    @State private var smsUnavailable = false
    @FocusState private var messageFocused: Bool

    private static let table = "FeatureComposer"
    private func T(_ key: String) -> String { L(key, table: Self.table) }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: IrisTheme.spacing) {
                    intro
                    inputCard
                    if model.hasDraft {
                        reviewCard.id("review")
                        locationCard
                        previewCard.id("preview")
                    }
                    if let last = model.lastSaved { lastStatusCard(last) }
                    safetyNote
                }
                .padding(IrisTheme.padding)
            }
            .onChange(of: model.hasDraft) { _, has in
                if has { withAnimation { proxy.scrollTo("review", anchor: .top) } }
            }
        }
        .onChange(of: a11yKey) { old, new in announceChanges(from: old, to: new) }
        .onChange(of: model.locationError) { _, error in
            if let error { announce(error) }
        }
        .onChange(of: model.translationNote) { _, note in
            if let note { announce(note) }
        }
        .background(IrisTheme.background)
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle(T("title"))
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button(T("action.done")) { messageFocused = false }
            }
        }
        .sheet(isPresented: $showMessageCompose) {
            if let body = model.smsBody {
                MessageComposeView(body: body) { result in
                    showMessageCompose = false
                    if result == .sent {
                        model.saveForBoard()
                        flash(T("toast.sent"))
                    } else if result == .failed {
                        flash(T("toast.sendFailed"))
                    }
                }
                .ignoresSafeArea()
            }
        }
        .alert(T("sms.unavailable.title"), isPresented: $smsUnavailable) {
            Button(T("action.ok"), role: .cancel) {}
        } message: {
            Text(T("sms.unavailable.body"))
        }
        .overlay(alignment: .bottom) { toastView }
        .onDisappear { speech.cancel() }
    }

    // MARK: Intro

    private var intro: some View {
        Text(T("intro"))
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    // MARK: Input

    private var inputCard: some View {
        @Bindable var model = model
        return IrisCard {
            HStack {
                Text(T("input.header")).font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Picker(T("lang.label"), selection: $model.lang) {
                    Text("TR").tag(Lang.tr)
                    Text("EN").tag(Lang.en)
                }
                .pickerStyle(.segmented)
                .frame(width: 110)
                .accessibilityLabel(T("lang.label"))
                .onChange(of: model.lang) { model.languageDidChange() }
            }

            ZStack(alignment: .topLeading) {
                TextEditor(text: $model.message)
                    .focused($messageFocused)
                    .frame(minHeight: 96)
                    .scrollContentBackground(.hidden)
                    .padding(6)
                    .background(IrisTheme.background, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .accessibilityLabel(T("input.a11y"))
                if model.message.isEmpty {
                    Text(T("input.placeholder"))
                        .foregroundStyle(.tertiary)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 14)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }

            voiceButton

            if speech.isRecording || (speech.isBusy && !speech.partial.isEmpty) {
                Text(speech.partial.isEmpty ? T("voice.listening") : speech.partial)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityLabel(T("voice.transcript.a11y"))
            }
            if let error = speech.errorMessage {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.caption)
                    .foregroundStyle(IrisTheme.emergency)
            }
            if let onDevice = speech.usedOnDevice {
                Label(onDevice ? T("voice.onDevice") : T("voice.server"),
                      systemImage: onDevice ? "iphone" : "network")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Button {
                messageFocused = false
                Task { await model.fillFromMessage() }
            } label: {
                if model.extracting {
                    HStack(spacing: 8) {
                        ProgressView().tint(.white)
                        Text(T("action.filling"))
                    }
                } else {
                    Label(T("action.fill"), systemImage: "wand.and.stars")
                }
            }
            .buttonStyle(.irisPrimary)
            .disabled(model.message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || model.extracting || speech.isRecording)

            aiStatusHint

            Button {
                messageFocused = false
                model.startManual()
            } label: {
                Label(T("action.manual"), systemImage: "list.bullet.rectangle")
                    .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
            }
            .buttonStyle(.bordered)
        }
    }

    private var voiceButton: some View {
        let recording = speech.isRecording
        return Label(recording ? T("voice.release") : T("voice.hold"),
                     systemImage: recording ? "waveform" : "mic.fill")
            .font(.headline)
            .frame(maxWidth: .infinity, minHeight: 56)
            .foregroundStyle(recording ? .white : IrisTheme.accent)
            .background(recording ? IrisTheme.emergency : IrisTheme.accent.opacity(0.12),
                        in: RoundedRectangle(cornerRadius: IrisTheme.cornerRadius, style: .continuous))
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { _ in
                        if !speech.isRecording && !speech.isBusy { startRecording() }
                    }
                    .onEnded { _ in speech.stop() }
            )
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(recording ? T("voice.stop.a11y") : T("voice.start.a11y"))
            .accessibilityHint(T("voice.hint.a11y"))
            .accessibilityAddTraits(.isButton)
            // VoiceOver: double-tap toggles recording instead of holding.
            .accessibilityAction {
                if speech.isRecording { speech.stop() } else { startRecording() }
            }
    }

    private func startRecording() {
        messageFocused = false
        let model = model
        // Synchronous, so a quick release (stop) before the Task below runs cancels the recording.
        speech.beginPress()
        Task {
            await speech.start(localeId: model.speechLocaleId) { text in
                let current = model.message.trimmingCharacters(in: .whitespacesAndNewlines)
                model.message = current.isEmpty ? text : current + " " + text
            }
        }
    }

    private var aiStatusHint: some View {
        let text: String
        let symbol: String
        if ai.onDevice.isAvailable {
            if model.lang == .tr && !ai.onDeviceSupportsTurkish {
                text = ai.cloud.isAvailable ? T("ai.hint.trCloud") : T("ai.hint.trNoCloud")
                symbol = "exclamationmark.triangle"
            } else {
                text = T("ai.hint.onDevice")
                symbol = "iphone"
            }
        } else if ai.cloud.isAvailable {
            text = T("ai.hint.cloud")
            symbol = "cloud"
        } else {
            text = T("ai.hint.none")
            symbol = "text.magnifyingglass"
        }
        return Label(text, systemImage: symbol)
            .font(.caption)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    // MARK: Review

    private var reviewCard: some View {
        @Bindable var model = model
        return IrisCard {
            HStack(alignment: .firstTextBaseline) {
                Text(T("review.header")).font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                originBadge
            }
            Text(T("review.hint"))
                .font(.caption)
                .foregroundStyle(.secondary)
            ForEach(model.fillNotes, id: \.self) { note in
                Label(note, systemImage: "info.circle")
                    .font(.caption)
                    .foregroundStyle(IrisTheme.offline)
                    .fixedSize(horizontal: false, vertical: true)
            }

            fieldTitle(T("field.state"))
            LazyVGrid(columns: dynamicTypeSize.isAccessibilitySize
                      ? [GridItem(.flexible())]
                      : [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                ForEach(StatusState.allCases, id: \.self) { state in
                    stateButton(state)
                }
            }
            if model.draft.state == nil {
                Text(T("field.state.required"))
                    .font(.caption)
                    .foregroundStyle(IrisTheme.emergency)
            }

            Divider()
            CountRow(title: T("field.people"), value: $model.draft.people, max: 9, table: Self.table)
            CountRow(title: T("field.injured"), value: $model.draft.injured, max: 9, table: Self.table)

            Divider()
            fieldTitle(T("field.building"))
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 8)], spacing: 8) {
                ForEach(BuildingState.allCases, id: \.self) { b in
                    Chip(title: T("building.\(b.rawValue)"), selected: model.draft.building == b.rawValue) {
                        model.draft.building = model.draft.building == b.rawValue ? nil : b.rawValue
                        model.refreshTime()
                    }
                }
            }

            Divider()
            fieldTitle(T("field.needs"))
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 8)], spacing: 8) {
                ForEach(Need.allCases, id: \.self) { need in
                    Chip(title: T("need.\(need.rawValue)"), selected: model.draft.needs.contains(need)) {
                        if model.draft.needs.contains(need) { model.draft.needs.remove(need) } else { model.draft.needs.insert(need) }
                        model.refreshTime()
                    }
                }
            }

            Divider()
            fieldTitle(T("field.name"))
            TextField(T("field.name.placeholder"), text: $model.draft.name)
                .textContentType(.givenName)
                .autocorrectionDisabled()
                .textFieldStyle(.roundedBorder)
            let folded = Fold.foldName(model.draft.name)
            if !model.draft.name.isEmpty && folded != model.draft.name.trimmingCharacters(in: .whitespaces) {
                Text(String(format: T("field.name.folded"), folded.isEmpty ? "-" : folded))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Toggle(T("field.name.remember"), isOn: $model.rememberName)
                .font(.subheadline)
        }
    }

    @ViewBuilder private var originBadge: some View {
        switch model.origin {
        case .ai(let source)?: SourceBadge(source: source)
        case .keywords?: Badge(text: T("origin.keywords"), systemImage: "text.magnifyingglass")
        case .manual?: Badge(text: T("origin.manual"), systemImage: "hand.tap")
        case nil: EmptyView()
        }
    }

    private func fieldTitle(_ text: String) -> some View {
        Text(text).font(.subheadline.weight(.semibold))
    }

    private func stateButton(_ state: StatusState) -> some View {
        let selected = model.draft.state == state
        let color = IrisTheme.stateColor(state.rawValue)
        return Button {
            model.draft.state = state
            model.refreshTime()
        } label: {
            Label(T("state.\(state.rawValue)"), systemImage: IrisTheme.stateSymbol(state.rawValue))
                .font(.subheadline.weight(.semibold))
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize, alignment: .leading)
                .padding(.horizontal, 10)
                .foregroundStyle(selected ? .white : color)
                .background(selected ? color : color.opacity(0.12),
                            in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    // MARK: Location

    private var locationCard: some View {
        IrisCard {
            Text(T("location.header")).font(.headline)
                .accessibilityAddTraits(.isHeader)
            if let hash = model.geohash {
                Label(String(format: T("location.added"), hash), systemImage: "location.fill")
                    .font(.subheadline)
                if model.locationIsApproximate {
                    Text(T("location.approximate"))
                        .font(.caption)
                        .foregroundStyle(IrisTheme.offline)
                }
                Button(role: .destructive) {
                    model.removeLocation()
                } label: {
                    Label(T("location.remove"), systemImage: "location.slash")
                        .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
                }
                .buttonStyle(.bordered)
            } else {
                Button {
                    Task { await model.addLocation() }
                } label: {
                    HStack(spacing: 8) {
                        if model.locating { ProgressView() } else { Image(systemName: "location") }
                        Text(model.locating ? T("location.locating") : T("location.add"))
                    }
                    .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
                }
                .buttonStyle(.bordered)
                .disabled(model.locating)
            }
            if let error = model.locationError {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.caption)
                    .foregroundStyle(IrisTheme.emergency)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(T("location.privacy"))
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: Preview + send

    private var previewCard: some View {
        IrisCard {
            Text(T("preview.header")).font(.headline)
                .accessibilityAddTraits(.isHeader)
            switch model.encoded {
            case nil:
                Text(T("preview.needState"))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            case .failure(let error)?:
                Label(String(format: T("preview.error"), error.field ?? "-"), systemImage: "xmark.octagon")
                    .font(.subheadline)
                    .foregroundStyle(IrisTheme.emergency)
            case .success(let code)?:
                preview(code: code)
            }
        }
    }

    @ViewBuilder private func preview(code: String) -> some View {
        let body = model.smsBody ?? code
        let septets = model.septets
        VStack(alignment: .leading, spacing: IrisTheme.spacing) {
        VStack(alignment: .leading, spacing: 6) {
            Text(T("preview.code"))
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Text(code)
                .font(.system(.callout, design: .monospaced).weight(.semibold))
                .textSelection(.enabled)
                .accessibilityLabel(String(format: T("preview.code.a11y"), code))
        }
        VStack(alignment: .leading, spacing: 6) {
            Text(T("preview.sms"))
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Text(body)
                .font(.callout)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(IrisTheme.background, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .textSelection(.enabled)
        }
        VStack(alignment: .leading, spacing: 4) {
            ProgressView(value: Double(min(septets, SMSBody.budget)), total: Double(SMSBody.budget))
                .tint(septets > SMSBody.budget ? IrisTheme.emergency : IrisTheme.onDevice)
            Text(String(format: T("preview.budget"), septets, SMSBody.budget))
                .font(.caption)
                .foregroundStyle(septets > SMSBody.budget ? IrisTheme.emergency : .secondary)
                .accessibilityLabel(String(format: T("preview.budget.a11y"), septets, SMSBody.budget))
        }
        if model.smsState == .shortened {
            Text(T("preview.shortened"))
                .font(.caption)
                .foregroundStyle(IrisTheme.offline)
                .fixedSize(horizontal: false, vertical: true)
        }
        if !GSM7.isGSM7(body) {
            Text(T("preview.notGsm"))
                .font(.caption)
                .foregroundStyle(IrisTheme.emergency)
        }
        }
        // One VoiceOver element for the whole status preview (code, SMS text, length).
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(previewA11yLabel(code: code, body: body, septets: septets))

        if remoteConfig.featureTranslate { translationSection }

        Button {
            sendSMS()
        } label: {
            Label(T("action.send"), systemImage: "message.fill")
        }
        .buttonStyle(.irisPrimary)
        .accessibilityHint(T("action.send.hint"))

        HStack(spacing: 8) {
            Button {
                copy()
            } label: {
                Label(T("action.copy"), systemImage: "doc.on.doc")
                    .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
            }
            .buttonStyle(.bordered)

            ShareLink(item: body) {
                Label(T("action.share"), systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
            }
            .buttonStyle(.bordered)
            .simultaneousGesture(TapGesture().onEnded { model.saveForBoard() })
        }

        Text(T("preview.youSend"))
            .font(.caption)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)

        Button(role: .destructive) {
            model.resetDraft()
        } label: {
            Text(T("action.startOver"))
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderless)
        .font(.subheadline)
    }

    private func sendSMS() {
        model.refreshTime()
        guard let body = model.smsBody else { return }
        if MessageComposeView.canSendText {
            showMessageCompose = true
            return
        }
        // No in-app composer (e.g. iPad without Messages, Simulator): try the sms: link, then copy.
        guard let url = SMSLink.url(body: body) else {
            copy()
            smsUnavailable = true
            return
        }
        openURL(url) { accepted in
            if accepted {
                model.saveForBoard()
            } else {
                copy()
                smsUnavailable = true
            }
        }
    }

    private func copy() {
        model.refreshTime()
        guard let body = model.smsBody else { return }
        UIPasteboard.general.string = body
        model.saveForBoard()
        flash(T("toast.copied"))
    }

    private func previewA11yLabel(code: String, body: String, septets: Int) -> String {
        var parts = [
            String(format: T("preview.code.a11y"), code),
            String(format: T("preview.sms.a11y"), body),
            String(format: T("preview.budget.a11y"), septets, SMSBody.budget),
        ]
        if model.smsState == .shortened { parts.append(T("preview.shortened")) }
        if model.translationIncluded, let t = model.activeTranslation {
            parts.append(String(format: T("translate.included.a11y"), t.target.label))
        }
        return parts.joined(separator: ". ")
    }

    // MARK: Translated line (online)

    private var translationSection: some View {
        @Bindable var model = model
        let online = network.isOnline
        return VStack(alignment: .leading, spacing: IrisTheme.spacing) {
        Divider()
        VStack(alignment: .leading, spacing: 8) {
            Text(T("translate.header"))
                .font(.subheadline.weight(.semibold))
                .accessibilityAddTraits(.isHeader)
            Text(T("translate.hint"))
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Picker(T("translate.target"), selection: $model.translateTarget) {
                Text(T("translate.none")).tag(String?.none)
                ForEach(model.translationTargets) { target in
                    Text(target.label).tag(Optional(target.code))
                }
            }
            .pickerStyle(.menu)
            .accessibilityLabel(T("translate.target"))

            if model.translateTarget != nil {
                Button {
                    Task { await model.translateHumanLine(online: network.isOnline, enabled: remoteConfig.featureTranslate) }
                } label: {
                    HStack(spacing: 8) {
                        if model.translating { ProgressView() } else { Image(systemName: "character.bubble") }
                        Text(model.translating ? T("translate.working") : T("translate.action"))
                    }
                    .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
                }
                .buttonStyle(.bordered)
                .disabled(!online || !ai.isAnyAvailable || model.translating)
                if !online {
                    Label(T("translate.note.offline"), systemImage: "wifi.slash")
                        .font(.caption)
                        .foregroundStyle(IrisTheme.offline)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            if let t = model.activeTranslation {
                HStack(alignment: .firstTextBaseline) {
                    Text(String(format: T("translate.result"), t.target.label))
                        .font(.caption.weight(.semibold))
                    Spacer()
                    SourceBadge(source: t.source)
                }
                Text(StatusSMS.foldLine(t.text))
                    .font(.callout)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
                    .background(IrisTheme.background, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .accessibilityLabel(String(format: T("translate.result.a11y"), t.target.label, StatusSMS.foldLine(t.text)))
                if let drop = model.translationDropNote {
                    Label(drop, systemImage: "exclamationmark.triangle")
                        .font(.caption)
                        .foregroundStyle(IrisTheme.offline)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    Text(T("translate.check"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Button(role: .destructive) {
                    model.removeTranslation()
                    announce(T("a11y.translation.removed"))
                } label: {
                    Label(T("translate.remove"), systemImage: "xmark.circle")
                        .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
                }
                .buttonStyle(.bordered)
            } else if let note = model.translationNote {
                Label(note, systemImage: "info.circle")
                    .font(.caption)
                    .foregroundStyle(IrisTheme.offline)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        Divider()
        }
    }

    // MARK: VoiceOver announcements

    private struct A11yKey: Equatable {
        var fill: Int
        var sms: ComposerModel.SMSState
        var hasLocation: Bool
        var translationIncluded: Bool
    }

    private var a11yKey: A11yKey {
        A11yKey(fill: model.fillGeneration, sms: model.smsState,
                hasLocation: model.geohash != nil, translationIncluded: model.translationIncluded)
    }

    /// One combined announcement per change, so VoiceOver does not cut one message off with the next.
    private func announceChanges(from old: A11yKey, to new: A11yKey) {
        var parts: [String] = []
        if new.fill != old.fill {
            switch model.origin {
            case .ai(let source)?:
                parts.append(T(source == .onDevice ? "a11y.filled.aiOnDevice" : "a11y.filled.aiCloud"))
            case .keywords?: parts.append(T("a11y.filled.keywords"))
            case .manual?: parts.append(T("a11y.filled.manual"))
            case nil: break
            }
        }
        if new.hasLocation != old.hasLocation, model.hasDraft {
            parts.append(T(new.hasLocation ? "a11y.location.added" : "a11y.location.removed"))
        }
        if new.translationIncluded != old.translationIncluded, new.translationIncluded {
            parts.append(T("a11y.translation.added"))
        }
        if new.sms != old.sms {
            switch new.sms {
            case .ready: parts.append(String(format: T("a11y.sms.ready"), model.septets, SMSBody.budget))
            case .shortened: parts.append(T("a11y.sms.tooLong"))
            case .none: break
            }
        }
        if !parts.isEmpty { announce(parts.joined(separator: " ")) }
    }

    private func announce(_ text: String) {
        AccessibilityNotification.Announcement(text).post()
    }

    // MARK: Last status

    private func lastStatusCard(_ entry: BoardEntry) -> some View {
        IrisCard {
            HStack {
                Image(systemName: IrisTheme.stateSymbol(entry.state.rawValue))
                    .foregroundStyle(IrisTheme.stateColor(entry.state.rawValue))
                Text(T("last.header")).font(.headline)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            Text(Board.line(entry, lang: model.lang, time: .relative))
                .font(.subheadline)
                .fixedSize(horizontal: false, vertical: true)
            Text(entry.code)
                .font(.system(.caption, design: .monospaced))
                .foregroundStyle(.secondary)
                .textSelection(.enabled)
            Text(T("last.hint"))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    // MARK: Safety

    private var safetyNote: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(T("safety.note"))
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Call112Button()
        }
        .padding(.top, 4)
    }

    // MARK: Toast

    @ViewBuilder private var toastView: some View {
        if let toast {
            Text(toast)
                .font(.subheadline.weight(.semibold))
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(.regularMaterial, in: Capsule())
                .padding(.bottom, 16)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .accessibilityAddTraits(.isStaticText)
        }
    }

    private func flash(_ text: String) {
        withAnimation { toast = text }
        announce(text)
        Task {
            try? await Task.sleep(for: .seconds(2.5))
            withAnimation { if toast == text { toast = nil } }
        }
    }
}

// MARK: - Small controls

/// Optional 0...max counter: "Not stated" until the user sets it.
private struct CountRow: View {
    let title: String
    @Binding var value: Int?
    let max: Int
    let table: String
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        // At accessibility text sizes the title gets its own line so the controls stay tappable.
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 8))
        layout {
            Text(title).font(.subheadline.weight(.semibold))
            if !dynamicTypeSize.isAccessibilitySize { Spacer() }
            HStack(spacing: 8) {
            if let v = value {
                Button {
                    value = Swift.max(0, v - 1)
                } label: {
                    Image(systemName: "minus.circle.fill").font(.title2)
                }
                .disabled(v == 0)
                .accessibilityLabel(L("count.decrease", table: table))
                Text("\(v)")
                    .font(.title3.monospacedDigit().weight(.semibold))
                    .frame(minWidth: 28)
                Button {
                    value = Swift.min(max, v + 1)
                } label: {
                    Image(systemName: "plus.circle.fill").font(.title2)
                }
                .disabled(v >= max)
                .accessibilityLabel(L("count.increase", table: table))
                Button {
                    value = nil
                } label: {
                    Image(systemName: "xmark.circle").font(.title3)
                }
                .foregroundStyle(.secondary)
                .accessibilityLabel(L("count.clear", table: table))
            } else {
                Text(L("count.notStated", table: table))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                Button(L("count.set", table: table)) { value = 0 }
                    .buttonStyle(.bordered)
            }
            }
        }
        .buttonStyle(.borderless)
        .frame(minHeight: IrisTheme.minTapSize)
        .accessibilityElement(children: .contain)
        .accessibilityValue(value.map(String.init) ?? L("count.notStated", table: table))
    }
}

private struct Chip: View {
    let title: String
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                Text(title).lineLimit(2).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .font(.subheadline)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .padding(.horizontal, 10)
            .foregroundStyle(selected ? IrisTheme.accent : .primary)
            .background(selected ? IrisTheme.accent.opacity(0.14) : IrisTheme.background,
                        in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

#Preview {
    NavigationStack { ComposerView() }
        .environment(NetworkMonitor.shared)
        .environment(AIService.shared)
}
