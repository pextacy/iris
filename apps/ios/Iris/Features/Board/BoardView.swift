import SwiftUI
import UIKit
import IrisCore

/// Strings for the Board feature (Feature/Board/<lang>.lproj/FeatureBoard.strings).
func BL(_ key: String) -> String { L(key, table: "FeatureBoard") }

/// Family board: paste or share incoming SMS statuses, decode them with the deterministic IrisCore codec,
/// and see who is safe and who needs help. Works fully offline; when Firebase is configured, a family group
/// syncs through Firestore (offline persistence). RootView adds the NavigationStack, offline banner and 112.
struct BoardView: View {
    @State private var store = BoardStore.shared
    @Environment(NetworkMonitor.self) private var network

    @State private var pasteText = ""
    @State private var joinCode = ""
    @State private var familyName = ""
    @State private var confirmClear = false
    @State private var confirmLeave = false
    @State private var showMyQR = false
    @State private var showScanner = false
    @State private var historyKey: String?
    @FocusState private var pasteFocused: Bool

    private var lang: Lang { Lang(rawValue: BundledResources.currentLanguage) ?? .en }
    private var auth: AuthService { AuthService.shared }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: IrisTheme.spacing * 1.5) {
                pasteSection
                myStatusSection
                boardSection
                invalidSection
                familySection
                footer
            }
            .padding(IrisTheme.padding)
        }
        .background(IrisTheme.background)
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle(BL("title"))
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button(BL("action.done")) { pasteFocused = false }
            }
        }
        .navigationDestination(item: $historyKey) { key in
            BoardHistoryView(personKey: key, lang: lang)
        }
        .sheet(isPresented: $showMyQR) {
            if let mine = store.myStatus { StatusQRSheet(entry: mine, lang: lang) }
        }
        .sheet(isPresented: $showScanner) {
            QRScanSheet(lang: lang,
                        onAddStatuses: { text in store.ingestScannedQR(text: text) },
                        onFamilyInvite: { url in handle(url: url) })
        }
        .onOpenURL(perform: handle(url:))
        .onAppear {
            store.family.startListeningIfPossible()
            takePendingInvite()
        }
        .onChange(of: store.pendingInviteCode) { takePendingInvite() }
        .onChange(of: auth.uid) { store.family.startListeningIfPossible() }
        .onChange(of: network.isOnline) { if network.isOnline { store.family.startListeningIfPossible() } }
        .confirmationDialog(BL("clear.confirm.title"), isPresented: $confirmClear, titleVisibility: .visible) {
            Button(BL("clear.confirm.action"), role: .destructive) { store.clearLocal() }
        } message: {
            Text(BL("clear.confirm.body"))
        }
        .confirmationDialog(BL("family.leave.confirm"), isPresented: $confirmLeave, titleVisibility: .visible) {
            Button(BL("family.leave"), role: .destructive) { store.family.leaveFamily() }
        }
    }

    // MARK: Incoming links

    private func handle(url: URL) {
        store.handle(url: url)
        takePendingInvite()
    }

    private func takePendingInvite() {
        if let code = store.pendingInviteCode {
            joinCode = code
            store.pendingInviteCode = nil
        }
    }

    private func readPasted() {
        let text = pasteText
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let summary = store.ingest(text: text)
        if summary.invalid == 0 && (summary.added + summary.unchanged) > 0 { pasteText = "" }
        pasteFocused = false
    }

    // MARK: Paste

    private var pasteSection: some View {
        IrisCard {
            Label(BL("paste.header"), systemImage: "text.bubble.fill")
                .font(.headline)
            Text(BL("paste.intro"))
                .font(.subheadline)
                .foregroundStyle(.secondary)

            ZStack(alignment: .topLeading) {
                if pasteText.isEmpty {
                    Text(BL("paste.placeholder"))
                        .foregroundStyle(.tertiary)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 8)
                        .accessibilityHidden(true)
                }
                TextEditor(text: $pasteText)
                    .focused($pasteFocused)
                    .font(.body.monospaced())
                    .frame(minHeight: 96, maxHeight: 200)
                    .scrollContentBackground(.hidden)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityLabel(BL("paste.a11y"))
            }
            .padding(6)
            .background(IrisTheme.background, in: RoundedRectangle(cornerRadius: 10, style: .continuous))

            HStack(spacing: IrisTheme.spacing) {
                // PasteButton reads the clipboard only on the user's tap (no paste permission prompt).
                PasteButton(payloadType: String.self) { strings in
                    let text = strings.joined(separator: "\n")
                    Task { @MainActor in
                        pasteText = text
                        readPasted()
                    }
                }
                .labelStyle(.titleAndIcon)
                .buttonBorderShape(.capsule)

                if !pasteText.isEmpty {
                    Button(BL("paste.clear"), role: .cancel) { pasteText = "" }
                        .buttonStyle(.bordered)
                        .buttonBorderShape(.capsule)
                }
                Spacer(minLength: 0)
            }

            Button(action: readPasted) {
                Label(BL("paste.read"), systemImage: "text.viewfinder")
            }
            .buttonStyle(.irisPrimary)
            .disabled(pasteText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

            Button { showScanner = true } label: {
                Label(BL("qr.scan.action"), systemImage: "qrcode.viewfinder")
                    .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
            }
            .buttonStyle(.bordered)
            .accessibilityHint(BL("qr.scan.hint.a11y"))

            if let s = store.lastScan {
                ScanSummaryView(summary: s) { store.dismissScanSummary() }
            }
            Text(BL("paste.privacy"))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    // MARK: My status

    private var myStatusSection: some View {
        VStack(alignment: .leading, spacing: IrisTheme.spacing) {
            SectionHeader(title: BL("mine.header"), systemImage: "person.crop.circle.fill")
            if let mine = store.myStatus {
                StatusCard(entry: mine, lang: lang, badge: .mine, updateCount: 0)
                Button { showMyQR = true } label: {
                    Label(BL("qr.show.action"), systemImage: "qrcode")
                        .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
                }
                .buttonStyle(.bordered)
                .accessibilityHint(BL("qr.show.hint"))
                if mine.name == nil {
                    Text(BL("mine.noName"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                if store.family.phase == .connected {
                    Button {
                        store.family.publish(mine, isMine: true)
                    } label: {
                        Label(BL("mine.publish"), systemImage: "person.3.sequence.fill")
                    }
                    .buttonStyle(.irisPrimary)
                    .accessibilityHint(BL("mine.publish.hint"))
                    if let r = store.family.lastPublish {
                        PublishResultView(result: r, online: network.isOnline)
                    }
                }
            } else {
                IrisCard {
                    Text(BL("mine.empty"))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    // MARK: Board

    private var boardSection: some View {
        VStack(alignment: .leading, spacing: IrisTheme.spacing) {
            SectionHeader(title: BL("board.header"), systemImage: "person.3.fill")
            let rows = store.entries
            if rows.isEmpty {
                IrisCard {
                    Label(BL("board.empty.title"), systemImage: "tray")
                        .font(.subheadline.weight(.semibold))
                    Text(BL("board.empty.body"))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            } else {
                BoardSummaryRow(entries: rows, lang: lang)
                ForEach(rows) { entry in
                    StatusCard(entry: entry, lang: lang,
                               badge: entry.origin == .firestore ? .family : (entry.origin == .qr ? .qr : .sms),
                               updateCount: store.updateCount(for: entry.personKey),
                               onShowHistory: { historyKey = entry.personKey })
                        .contextMenu { contextMenu(for: entry) }
                }
            }
        }
    }

    @ViewBuilder
    private func contextMenu(for entry: BoardEntry) -> some View {
        Button {
            historyKey = entry.personKey
        } label: {
            Label(BL("card.history"), systemImage: "clock.arrow.circlepath")
        }
        Button {
            UIPasteboard.general.string = entry.code
        } label: {
            Label(BL("card.copyCode"), systemImage: "doc.on.doc")
        }
        Button {
            UIPasteboard.general.string = Board.line(entry, lang: lang, time: .utc)
        } label: {
            Label(BL("card.copyLine"), systemImage: "text.quote")
        }
        if store.family.phase == .connected, entry.origin != .firestore, !store.isOnFamilyBoard(entry) {
            Button {
                store.family.publish(entry, isMine: false)
            } label: {
                Label(BL("card.shareFamily"), systemImage: "person.3.sequence.fill")
            }
        }
        if entry.origin != .firestore {
            Button(role: .destructive) {
                store.remove(entry)
            } label: {
                Label(BL("card.remove"), systemImage: "trash")
            }
        }
    }

    // MARK: Invalid codes

    @ViewBuilder
    private var invalidSection: some View {
        if !store.invalid.isEmpty {
            VStack(alignment: .leading, spacing: IrisTheme.spacing) {
                HStack {
                    SectionHeader(title: BL("invalid.header"), systemImage: "exclamationmark.bubble.fill")
                    Spacer()
                    Button(BL("invalid.clear")) { store.clearInvalid() }
                        .font(.subheadline)
                }
                IrisCard {
                    Text(BL("invalid.intro"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    ForEach(store.invalid) { item in
                        InvalidRow(item: item, lang: lang) { store.removeInvalid(item) }
                        if item.id != store.invalid.last?.id { Divider() }
                    }
                }
            }
        }
    }

    // MARK: Family (Firestore)

    private var familySection: some View {
        VStack(alignment: .leading, spacing: IrisTheme.spacing) {
            SectionHeader(title: BL("family.header"), systemImage: "house.and.flag.fill")
            IrisCard {
                switch store.family.phase {
                case .unavailable:
                    Label(BL("family.unavailable.title"), systemImage: "icloud.slash")
                        .font(.subheadline.weight(.semibold))
                    Text(BL("family.unavailable.body"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                case .needsSignIn:
                    Label(BL("family.signIn.title"), systemImage: "icloud.slash")
                        .font(.subheadline.weight(.semibold))
                    Text(BL(network.isOnline ? "family.signIn.online" : "family.signIn.offline"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    if let m = store.family.membership {
                        Text(String(format: BL("family.savedGroup"), m.name))
                            .font(.caption)
                    }
                case .idle:
                    familyJoinCreate
                case .connected:
                    familyConnected
                }
                if let err = store.family.lastError {
                    Label(err, systemImage: "exclamationmark.triangle")
                        .font(.caption)
                        .foregroundStyle(IrisTheme.offline)
                }
            }
        }
    }

    private var familyJoinCreate: some View {
        VStack(alignment: .leading, spacing: IrisTheme.spacing) {
            Text(BL("family.intro"))
                .font(.subheadline)
                .foregroundStyle(.secondary)

            Text(BL("family.join.header")).font(.subheadline.weight(.semibold))
            TextField(BL("family.join.placeholder"), text: $joinCode)
                .textFieldStyle(.roundedBorder)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.body.monospaced())
            Button(BL("family.join.action")) {
                store.family.joinFamily(code: joinCode)
                joinCode = ""
            }
            .buttonStyle(.bordered)
            .disabled(BoardFamilySync.normalizeInviteCode(joinCode).isEmpty || store.family.isWorking)

            Divider()

            Text(BL("family.create.header")).font(.subheadline.weight(.semibold))
            TextField(BL("family.create.placeholder"), text: $familyName)
                .textFieldStyle(.roundedBorder)
            Button(BL("family.create.action")) {
                store.family.createFamily(name: familyName)
                familyName = ""
            }
            .buttonStyle(.bordered)
            .disabled(familyName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.family.isWorking)

            Text(BL("family.privacy"))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private var familyConnected: some View {
        if let m = store.family.membership {
            HStack {
                Label(m.name, systemImage: "person.3.fill")
                    .font(.headline)
                Spacer()
                if store.family.memberCount > 0 {
                    Badge(text: String(format: BL("family.members"), store.family.memberCount))
                }
            }
            syncState
            VStack(alignment: .leading, spacing: 4) {
                Text(BL("family.invite.header")).font(.caption.weight(.semibold))
                Text(m.id)
                    .font(.callout.monospaced())
                    .textSelection(.enabled)
                    .accessibilityLabel(BL("family.invite.a11y"))
            }
            HStack(spacing: IrisTheme.spacing) {
                Button {
                    UIPasteboard.general.string = m.id
                } label: {
                    Label(BL("family.invite.copy"), systemImage: "doc.on.doc")
                }
                .buttonStyle(.bordered)
                ShareLink(item: String(format: BL("family.invite.message"), m.name, m.id, BoardFamilySync.inviteLink(m.id))) {
                    Label(BL("family.invite.share"), systemImage: "square.and.arrow.up")
                }
                .buttonStyle(.bordered)
            }
            Text(BL("family.invite.footer"))
                .font(.caption)
                .foregroundStyle(.secondary)
            if store.family.ignoredRemote > 0 {
                Text(String(format: BL("family.ignored"), store.family.ignoredRemote))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Button(BL("family.leave"), role: .destructive) { confirmLeave = true }
                .font(.subheadline)
        }
    }

    private var syncState: some View {
        let (key, symbol, tint): (String, String, Color) = {
            if store.family.hasPendingWrites { return ("family.sync.pending", "arrow.triangle.2.circlepath", IrisTheme.offline) }
            if !network.isOnline || store.family.isFromCache { return ("family.sync.cache", "internaldrive", IrisTheme.offline) }
            return ("family.sync.live", "checkmark.icloud", IrisTheme.onDevice)
        }()
        return Label(BL(key), systemImage: symbol)
            .font(.caption)
            .foregroundStyle(tint)
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let err = store.storageError {
                Label(String(format: BL("storage.error"), err), systemImage: "externaldrive.badge.exclamationmark")
                    .font(.caption)
                    .foregroundStyle(IrisTheme.offline)
            }
            Text(BL("footer.safety"))
                .font(.caption)
                .foregroundStyle(.secondary)
            if !store.localEntries.isEmpty || !store.invalid.isEmpty {
                Button(BL("clear.action"), role: .destructive) { confirmClear = true }
                    .font(.subheadline)
            }
        }
        .padding(.top, IrisTheme.spacing)
    }
}

// MARK: - Components

private struct SectionHeader: View {
    let title: String
    let systemImage: String

    var body: some View {
        Label(title, systemImage: systemImage)
            .font(.title3.weight(.semibold))
            .accessibilityAddTraits(.isHeader)
    }
}

private struct ScanSummaryView: View {
    let summary: BoardScanSummary
    let dismiss: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: summary.added > 0 ? "checkmark.circle.fill" : (summary.invalid > 0 ? "exclamationmark.triangle.fill" : "info.circle.fill"))
                .foregroundStyle(summary.added > 0 ? IrisTheme.onDevice : IrisTheme.offline)
            VStack(alignment: .leading, spacing: 2) {
                if summary.added + summary.unchanged + summary.invalid == 0 {
                    Text(BL("scan.none"))
                } else {
                    if summary.added > 0 { Text(String(format: BL("scan.added"), summary.added)) }
                    if summary.unchanged > 0 { Text(String(format: BL("scan.unchanged"), summary.unchanged)) }
                    if summary.invalid > 0 { Text(String(format: BL("scan.invalid"), summary.invalid)) }
                }
            }
            .font(.subheadline)
            Spacer(minLength: 0)
            Button(action: dismiss) { Image(systemName: "xmark") }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                .accessibilityLabel(BL("action.dismiss"))
        }
        .padding(10)
        .background(IrisTheme.background, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

private struct PublishResultView: View {
    let result: BoardFamilySync.PublishResult
    let online: Bool

    var body: some View {
        let (text, symbol, tint): (String, String, Color) = {
            switch result {
            case .queued:
                return (BL(online ? "publish.sending" : "publish.queued"), "clock.arrow.circlepath", IrisTheme.offline)
            case .synced:
                return (BL("publish.synced"), "checkmark.icloud", IrisTheme.onDevice)
            case .keptNewer:
                return (BL("publish.keptNewer"), "clock.badge.checkmark", .secondary)
            case let .failed(msg):
                return (String(format: BL("publish.failed"), msg), "exclamationmark.icloud", IrisTheme.emergency)
            }
        }()
        Label(text, systemImage: symbol)
            .font(.caption)
            .foregroundStyle(tint)
    }
}

/// Counts per state, most urgent first.
private struct BoardSummaryRow: View {
    let entries: [BoardEntry]
    let lang: Lang

    var body: some View {
        let counts = Dictionary(grouping: entries, by: \.state).mapValues(\.count)
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Board.urgency, id: \.self) { state in
                    if let n = counts[state], n > 0 {
                        Badge(text: "\(n) \(Board.stateLabels[lang]?[state] ?? state.rawValue)",
                              systemImage: IrisTheme.stateSymbol(state.rawValue),
                              tint: IrisTheme.stateColor(state.rawValue))
                    }
                }
            }
        }
    }
}

enum BoardCardBadge { case mine, sms, family, qr }

/// One person on the board: state colour, people, injured, building, needs, place and relative time.
struct StatusCard: View {
    let entry: BoardEntry
    let lang: Lang
    let badge: BoardCardBadge
    let updateCount: Int
    /// When set, tapping the card (or the History button) opens this person's history.
    var onShowHistory: (() -> Void)? = nil

    @State private var showCode = false
    @Environment(\.openURL) private var openURL

    private var stateColor: Color { IrisTheme.stateColor(entry.state.rawValue) }

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            RoundedRectangle(cornerRadius: 3)
                .fill(stateColor)
                .frame(width: 6)
                .padding(.vertical, 4)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 10) {
                header
                details
                if !entry.needs.isEmpty { needs }
                if let g = entry.geohash, let box = Geohash.decode(g) { place(box) }
                footer
            }
            .padding(.leading, 12)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(IrisTheme.padding)
        .background(IrisTheme.card, in: RoundedRectangle(cornerRadius: IrisTheme.cornerRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: IrisTheme.cornerRadius, style: .continuous)
                .strokeBorder(stateColor.opacity(entry.state == .safe ? 0 : 0.35), lineWidth: 1)
        )
        .contentShape(RoundedRectangle(cornerRadius: IrisTheme.cornerRadius, style: .continuous))
        // Inner buttons (place, code) keep their own taps; anywhere else opens the history.
        .onTapGesture { onShowHistory?() }
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: BL("card.history")) { onShowHistory?() }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: IrisTheme.stateSymbol(entry.state.rawValue))
                .foregroundStyle(stateColor)
                .font(.title3)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(Board.displayName(name: entry.name, code: entry.code, lang: lang))
                    .font(.headline)
                Text(Board.stateLabels[lang]?[entry.state] ?? entry.state.rawValue)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(stateColor)
            }
            Spacer(minLength: 4)
            originBadge
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var originBadge: some View {
        switch badge {
        case .mine: Badge(text: BL("badge.mine"), systemImage: "person.fill", tint: IrisTheme.accent)
        case .sms: Badge(text: BL("badge.sms"), systemImage: "message.fill")
        case .family: Badge(text: BL("badge.family"), systemImage: "icloud.fill", tint: IrisTheme.cloud)
        case .qr: Badge(text: BL("badge.qr"), systemImage: "qrcode")
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let p = entry.people {
                detail("person.2.fill", p == 0 ? BL("card.people.alone")
                                               : String(format: BL(p == 1 ? "card.people.one" : "card.people.n"), p))
            }
            if let j = entry.injured {
                detail("cross.case.fill", j == 0 ? BL("card.injured.none") : String(format: BL("card.injured.n"), j),
                       tint: j > 0 ? IrisTheme.stateColor("I") : nil)
            }
            if let b = entry.building, let label = Board.buildingLabels[lang]?[b] {
                detail(Self.buildingSymbol(b), label.prefix(1).uppercased() + label.dropFirst(),
                       tint: b == 2 ? IrisTheme.emergency : (b == 1 ? IrisTheme.stateColor("H") : nil))
            }
        }
        .font(.subheadline)
    }

    private func detail(_ symbol: String, _ text: String, tint: Color? = nil) -> some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: symbol).foregroundStyle(tint ?? .secondary)
        }
    }

    static func buildingSymbol(_ b: Int) -> String {
        switch b {
        case 0: return "building.2.fill"
        case 1: return "building.2.crop.circle"
        case 2: return "exclamationmark.triangle.fill"
        default: return "figure.walk"
        }
    }

    private var needs: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(BL("card.needs")).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            FlowChips(items: entry.needs.map { need in
                (Board.needLabels[lang]?[need] ?? need.rawValue, Self.needSymbol(need), need == .rescue)
            })
        }
    }

    static func needSymbol(_ n: Need) -> String {
        switch n {
        case .water: return "drop.fill"
        case .food: return "fork.knife"
        case .medicine: return "pills.fill"
        case .shelter: return "tent.fill"
        case .charging: return "battery.25percent"
        case .rescue: return "light.beacon.max.fill"
        }
    }

    private func place(_ box: Geohash.Box) -> some View {
        let lat = String(format: "%.4f", box.lat)
        let lon = String(format: "%.4f", box.lon)
        return Button {
            let label = Board.displayName(name: entry.name, code: entry.code, lang: lang)
                .addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
            if let url = URL(string: "https://maps.apple.com/?ll=\(lat),\(lon)&q=\(label)") { openURL(url) }
        } label: {
            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text(BL("card.place"))
                    Text("\(lat), \(lon) (±150 m)")
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                }
            } icon: {
                Image(systemName: "mappin.and.ellipse")
            }
            .font(.subheadline)
        }
        .buttonStyle(.plain)
        .foregroundStyle(IrisTheme.accent)
        .accessibilityHint(BL("card.place.hint"))
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: "clock").accessibilityHidden(true)
                // Refresh the relative time every minute.
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    Text(Board.formatTime(entry.t, lang: lang, mode: .relative, now: context.date))
                }
                Spacer(minLength: 0)
                if let onShowHistory {
                    Button(action: onShowHistory) {
                        Label(updateCount > 1 ? String(format: BL("card.updates"), updateCount) : BL("card.history"),
                              systemImage: "clock.arrow.circlepath")
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(IrisTheme.accent)
                    .accessibilityHint(BL("card.history.hint"))
                } else if updateCount > 1 {
                    Text(String(format: BL("card.updates"), updateCount))
                }
                Button {
                    withAnimation { showCode.toggle() }
                } label: {
                    Image(systemName: showCode ? "chevron.up" : "barcode")
                }
                .buttonStyle(.plain)
                .accessibilityLabel(BL(showCode ? "card.hideCode" : "card.showCode"))
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            if showCode {
                Text(entry.code)
                    .font(.caption.monospaced())
                    .textSelection(.enabled)
                    .foregroundStyle(.secondary)
                    .accessibilityLabel(BL("card.code.a11y"))
            }
        }
    }
}

/// Simple wrapping chips.
private struct FlowChips: View {
    /// (label, symbol, urgent)
    let items: [(String, String, Bool)]

    var body: some View {
        ChipLayout(spacing: 6) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                Badge(text: item.0, systemImage: item.1, tint: item.2 ? IrisTheme.emergency : IrisTheme.accent)
            }
        }
    }
}

private struct ChipLayout: Layout {
    var spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, rowH: CGFloat = 0, maxX: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0 && x + s.width > width { x = 0; y += rowH + spacing; rowH = 0 }
            x += s.width + spacing
            rowH = max(rowH, s.height)
            maxX = max(maxX, x - spacing)
        }
        return CGSize(width: min(maxX, width), height: y + rowH)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, rowH: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > bounds.minX && x + s.width > bounds.maxX { x = bounds.minX; y += rowH + spacing; rowH = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
            x += s.width + spacing
            rowH = max(rowH, s.height)
        }
    }
}

private struct InvalidRow: View {
    let item: BoardInvalidItem
    let lang: Lang
    let remove: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: item.reason == "TRUNCATED" ? "scissors" : "exclamationmark.triangle.fill")
                .foregroundStyle(IrisTheme.offline)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(Board.describeInvalid(item.invalidReason, lang: lang))
                    .font(.subheadline.weight(.semibold))
                Text(item.snippet)
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                    .lineLimit(3)
            }
            Spacer(minLength: 0)
            Button(action: remove) { Image(systemName: "xmark.circle.fill") }
                .buttonStyle(.plain)
                .foregroundStyle(.tertiary)
                .accessibilityLabel(BL("invalid.remove"))
        }
        .accessibilityElement(children: .combine)
    }
}

#Preview {
    NavigationStack { BoardView() }
        .environment(NetworkMonitor.shared)
        .environment(FirebaseBootstrap.shared)
        .environment(AIService.shared)
}
