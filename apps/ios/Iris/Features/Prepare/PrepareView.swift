import SwiftUI
import IrisCore

private let T = "FeaturePrepare"
private func P(_ key: String) -> String { L(key, table: T) }
private func P(_ key: String, _ args: CVarArg...) -> String { String(format: L(key, table: T), arguments: args) }

/// Prepare mode (before a disaster): household plan, meeting points, out-of-area contact and a
/// go-bag checklist. Guidance on this screen is quoted from the stored guide pack with passage
/// ids; everything else is typed by the user. Works offline; family sync is optional.
struct PrepareView: View {
    @State private var store = PrepareStore.shared
    @AppStorage("iris.prepare.guideLang") private var guideLangRaw = BundledResources.currentLanguage
    @Environment(\.scenePhase) private var scenePhase

    @State private var content: PrepareContent?
    @State private var showClearConfirm = false

    private var guideLang: Lang { Lang(rawValue: guideLangRaw) ?? .en }

    var body: some View {
        List {
            summarySection
            if let content {
                overviewSection(content)
                membersSection(content)
                meetingSection(content)
                contactsSection(content)
                goBagSection(content)
                customItemsSection
            } else {
                Section {
                    Label(P("guide.missing"), systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.secondary)
                }
                membersSection(nil)
                meetingSection(nil)
                contactsSection(nil)
                customItemsSection
            }
            SafeStatusSection(plan: store.state.plan)
            shareSection
            PlanSyncSection(store: store, family: BoardStore.shared.family)
            if let content { sourcesSection(content) }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(L("tab.prepare"))
        .task(id: guideLangRaw) { content = PrepareContent.load(lang: guideLang) }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { store.flush() }
        }
        .confirmationDialog(P("bag.clear.confirm"), isPresented: $showClearConfirm, titleVisibility: .visible) {
            Button(P("bag.clear"), role: .destructive) { store.clearPacked() }
            Button(P("action.cancel"), role: .cancel) {}
        }
    }

    // MARK: - Summary

    private var summarySection: some View {
        Section {
            VStack(alignment: .leading, spacing: IrisTheme.spacing) {
                Text(P("intro"))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                HStack(spacing: IrisTheme.spacing) {
                    ProgressTile(title: P("summary.plan"),
                                 value: store.state.plan.filledParts,
                                 total: HouseholdPlan.partCount,
                                 symbol: "house.and.flag.fill")
                    ProgressTile(title: P("summary.bag"),
                                 value: packedCount,
                                 total: bagTotal,
                                 symbol: "bag.fill")
                }
                Picker(P("guide.language"), selection: $guideLangRaw) {
                    Text("Türkçe").tag("tr")
                    Text("English").tag("en")
                }
                .pickerStyle(.segmented)
                .accessibilityLabel(P("guide.language"))
                Text(P("guide.language.footer"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .padding(.vertical, 4)
        }
    }

    private var bagTotal: Int { (content?.itemCount ?? 0) + store.state.customItems.count }

    private var packedCount: Int {
        let ids = (content?.allItemIds ?? []).union(store.state.customItems.map(\.id))
        return store.state.packed.intersection(ids).count
    }

    private func overviewSection(_ content: PrepareContent) -> some View {
        Section {
            GuideTips(passages: content.tips(.overview), expandedByDefault: false, label: P("tips.overview"))
        }
    }

    // MARK: - Household

    private func membersSection(_ content: PrepareContent?) -> some View {
        Section {
            if store.state.plan.members.isEmpty {
                Text(P("members.empty")).font(.subheadline).foregroundStyle(.secondary)
            }
            ForEach(store.state.plan.members) { member in
                MemberEditor(member: memberBinding(member.id))
            }
            .onDelete { offsets in
                store.updatePlan { $0.members.remove(atOffsets: offsets) }
            }
            Button {
                store.updatePlan { $0.members.append(PlanMember()) }
            } label: {
                Label(P("members.add"), systemImage: "person.badge.plus")
            }
            .disabled(store.state.plan.members.count >= 20)
            if let content { GuideTips(passages: content.tips(.members)) }
        } header: {
            Text(P("members.header"))
        } footer: {
            Text(P("members.footer"))
        }
    }

    private func memberBinding(_ id: String) -> Binding<PlanMember> {
        Binding(
            get: { store.state.plan.members.first { $0.id == id } ?? PlanMember(id: id) },
            set: { value in
                store.updatePlan { plan in
                    if let i = plan.members.firstIndex(where: { $0.id == id }) { plan.members[i] = value }
                }
            }
        )
    }

    // MARK: - Meeting points

    private func meetingSection(_ content: PrepareContent?) -> some View {
        Section {
            ForEach(MeetingKind.allCases) { kind in
                MeetingEditor(kind: kind, point: meetingBinding(kind))
                if kind == .assemblyArea, let content {
                    GuideTips(passages: content.tips(.assembly))
                }
            }
            if let content { GuideTips(passages: content.tips(.meeting)) }
        } header: {
            Text(P("meeting.header"))
        } footer: {
            Text(P("meeting.footer"))
        }
    }

    private func meetingBinding(_ kind: MeetingKind) -> Binding<MeetingPoint> {
        Binding(
            get: { store.state.plan.meeting(kind) },
            set: { value in store.updatePlan { $0.setMeeting(value) } }
        )
    }

    // MARK: - Contacts

    @ViewBuilder
    private func contactsSection(_ content: PrepareContent?) -> some View {
        Section {
            ContactEditor(contact: contactBinding(\.outOfArea), cityPrompt: P("contact.city.outOfArea"))
            if let content {
                GuideTips(passages: content.tips(.outOfArea))
                GuideTips(passages: content.tips(.communication), label: P("tips.communication"))
            }
        } header: {
            Text(P("outOfArea.header"))
        } footer: {
            Text(P("outOfArea.footer"))
        }

        Section {
            ContactEditor(contact: contactBinding(\.inCity), cityPrompt: P("contact.city.inCity"))
            if let content { GuideTips(passages: content.tips(.inCity)) }
        } header: {
            Text(P("inCity.header"))
        } footer: {
            Text(P("inCity.footer"))
        }
    }

    private func contactBinding(_ path: WritableKeyPath<HouseholdPlan, PlanContact>) -> Binding<PlanContact> {
        Binding(
            get: { store.state.plan[keyPath: path] },
            set: { value in store.updatePlan { $0[keyPath: path] = value } }
        )
    }

    // MARK: - Go-bag

    @ViewBuilder
    private func goBagSection(_ content: PrepareContent) -> some View {
        Section {
            GuideTips(passages: content.tips(.bagWhy) + content.tips(.bagWhere), label: P("tips.bag"))
        } header: {
            Text(P("bag.header"))
        }

        ForEach(content.goBag) { group in
            Section {
                ForEach(group.items) { item in
                    CheckRow(text: item.label,
                             checked: store.state.packed.contains(item.id)) {
                        store.togglePacked(item.id)
                    }
                }
            } header: {
                Text(verbatim: group.passage.section)
            } footer: {
                CitationLine(passage: group.passage)
            }
        }

        Section {
            GuideTips(passages: content.tips(.bagCare), label: P("tips.bagCare"))
            Button(role: .destructive) {
                showClearConfirm = true
            } label: {
                Label(P("bag.clear"), systemImage: "arrow.counterclockwise")
            }
            .disabled(store.state.packed.isEmpty)
        }
    }

    private var customItemsSection: some View {
        Section {
            ForEach(store.state.customItems) { item in
                CheckRow(text: item.text, checked: store.state.packed.contains(item.id)) {
                    store.togglePacked(item.id)
                }
            }
            .onDelete { store.removeCustomItems(at: $0) }
            AddCustomItemRow { store.addCustomItem($0) }
        } header: {
            Text(P("custom.header"))
        } footer: {
            Text(P("custom.footer"))
        }
    }

    // MARK: - Share

    private var shareSection: some View {
        Section {
            ShareLink(item: PlanText.render(store.state.plan)) {
                Label(P("share.plan"), systemImage: "square.and.arrow.up")
            }
            .disabled(store.state.plan.isEmpty)
        } footer: {
            Text(P("share.footer"))
        }
    }

    // MARK: - Sources

    private func sourcesSection(_ content: PrepareContent) -> some View {
        Section {
            ForEach(content.sources) { source in
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: source.title).font(.subheadline)
                    Text(verbatim: "\(source.publisher) · \(source.date) · \(source.licence)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    if let url = URL(string: source.url) {
                        Link(source.url, destination: url).font(.caption)
                    }
                }
                .accessibilityElement(children: .combine)
            }
        } header: {
            Text(P("sources.header"))
        } footer: {
            Text(P("sources.footer", content.packVersion))
        }
    }
}

// MARK: - Components

private struct ProgressTile: View {
    let title: String
    let value: Int
    let total: Int
    let symbol: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(title, systemImage: symbol)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Text("\(value)/\(total)")
                .font(.title2.weight(.bold).monospacedDigit())
            ProgressView(value: Double(value), total: Double(max(total, 1)))
                .tint(value >= total && total > 0 ? IrisTheme.onDevice : IrisTheme.accent)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(IrisTheme.background, in: RoundedRectangle(cornerRadius: IrisTheme.cornerRadius, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityValue(P("a11y.progress", value, total))
    }
}

/// Collapsible quotes from the guide, each with its passage id and source.
private struct GuideTips: View {
    let passages: [CitedPassage]
    var expandedByDefault = false
    var label: String = P("tips.fromGuide")
    @State private var expanded: Bool?

    var body: some View {
        if !passages.isEmpty {
            DisclosureGroup(isExpanded: Binding(get: { expanded ?? expandedByDefault }, set: { expanded = $0 })) {
                VStack(alignment: .leading, spacing: IrisTheme.spacing) {
                    ForEach(passages) { passage in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(verbatim: "“\(passage.text)”")
                                .font(.callout)
                                .textSelection(.enabled)
                            CitationLine(passage: passage)
                        }
                    }
                }
                .padding(.vertical, 4)
            } label: {
                Label(label, systemImage: "book.closed")
                    .font(.subheadline.weight(.medium))
            }
        }
    }
}

/// "Publisher · Title · passage-id", tappable to the public source when it has a URL.
private struct CitationLine: View {
    let passage: CitedPassage

    var body: some View {
        let text = [passage.publisher, passage.title, passage.id].filter { !$0.isEmpty }.joined(separator: " · ")
        Group {
            if let url = URL(string: passage.url), !passage.url.isEmpty {
                Link(destination: url) { Text(text).multilineTextAlignment(.leading) }
            } else {
                Text(text)
            }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .accessibilityLabel(P("a11y.citation", passage.id, passage.publisher))
    }
}

private struct CheckRow: View {
    let text: String
    let checked: Bool
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(checked ? IrisTheme.onDevice : .secondary)
                Text(text)
                    .foregroundStyle(.primary)
                    .strikethrough(checked, color: .secondary)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .frame(minHeight: IrisTheme.minTapSize - 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text)
        .accessibilityValue(checked ? P("a11y.packed") : P("a11y.notPacked"))
        .accessibilityAddTraits(checked ? [.isButton, .isSelected] : .isButton)
    }
}

private struct MemberEditor: View {
    @Binding var member: PlanMember

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField(P("member.name"), text: $member.name)
                .font(.headline)
                .textContentType(.name)
                .submitLabel(.next)
            TextField(P("member.phone"), text: $member.phone)
                .keyboardType(.phonePad)
                .textContentType(.telephoneNumber)
            TextField(P("member.notes"), text: $member.notes, axis: .vertical)
                .lineLimit(1...3)
                .font(.subheadline)
        }
        .padding(.vertical, 4)
    }
}

private struct MeetingEditor: View {
    let kind: MeetingKind
    @Binding var point: MeetingPoint

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(P(kind.titleKey), systemImage: kind.symbol)
                .font(.subheadline.weight(.semibold))
            TextField(P("meeting.place"), text: $point.place, axis: .vertical)
                .lineLimit(1...3)
                .textContentType(.fullStreetAddress)
            TextField(P("meeting.notes"), text: $point.notes, axis: .vertical)
                .lineLimit(1...3)
                .font(.subheadline)
        }
        .padding(.vertical, 4)
    }
}

private struct ContactEditor: View {
    @Binding var contact: PlanContact
    let cityPrompt: String
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField(P("contact.name"), text: $contact.name)
                .textContentType(.name)
            TextField(P("contact.phone"), text: $contact.phone)
                .keyboardType(.phonePad)
                .textContentType(.telephoneNumber)
            TextField(cityPrompt, text: $contact.city)
                .textContentType(.addressCity)
            if let url = smsURL {
                Button {
                    openURL(url)
                } label: {
                    Label(P("contact.message"), systemImage: "message.fill")
                }
                .buttonStyle(.borderless)
                .accessibilityHint(P("contact.message.hint"))
            }
        }
        .padding(.vertical, 4)
    }

    /// Opens the system Messages composer addressed to this contact; the user writes and sends.
    private var smsURL: URL? {
        let digits = contact.phone.filter { $0.isNumber || $0 == "+" }
        guard digits.count >= 3 else { return nil }
        return URL(string: "sms:\(digits)")
    }
}

private struct AddCustomItemRow: View {
    let add: (String) -> Void
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        HStack {
            TextField(P("custom.placeholder"), text: $text)
                .focused($focused)
                .submitLabel(.done)
                .onSubmit(commit)
            Button(action: commit) {
                Image(systemName: "plus.circle.fill").font(.title3)
            }
            .buttonStyle(.borderless)
            .disabled(text.prepareIsBlank)
            .accessibilityLabel(P("custom.add"))
        }
    }

    private func commit() {
        guard !text.prepareIsBlank else { return }
        add(text)
        text = ""
    }
}

// MARK: - Plain-text plan (for the share sheet)

enum PlanText {
    /// The plan as plain text in the UI language. Only what the user typed; nothing is added.
    static func render(_ plan: HouseholdPlan) -> String {
        var lines: [String] = [P("share.title")]
        let members = plan.members.filter { !$0.isEmpty }
        if !members.isEmpty {
            lines.append("")
            lines.append(P("members.header") + ":")
            for m in members {
                var line = "- " + (m.name.prepareIsBlank ? "?" : m.name)
                if !m.phone.prepareIsBlank { line += " · " + m.phone }
                if !m.notes.prepareIsBlank { line += " (" + m.notes + ")" }
                lines.append(line)
            }
        }
        let points = plan.meetingPoints.filter { !$0.isEmpty }
        if !points.isEmpty {
            lines.append("")
            lines.append(P("meeting.header") + ":")
            for p in points {
                var line = "- " + P(p.kind.titleKey) + ": " + p.place
                if !p.notes.prepareIsBlank { line += " (" + p.notes + ")" }
                lines.append(line)
            }
        }
        for (header, contact) in [(P("outOfArea.header"), plan.outOfArea), (P("inCity.header"), plan.inCity)]
        where !contact.isEmpty {
            lines.append("")
            lines.append(header + ":")
            lines.append("- " + [contact.name, contact.phone, contact.city].filter { !$0.prepareIsBlank }.joined(separator: " · "))
        }
        lines.append("")
        lines.append(P("share.emergency"))
        return lines.joined(separator: "\n")
    }
}

#Preview {
    NavigationStack { PrepareView() }
        .environment(NetworkMonitor.shared)
}
