import SwiftUI
import IrisCore

private let T = "FeaturePrepare"
private func P(_ key: String) -> String { L(key, table: T) }
private func P(_ key: String, _ args: CVarArg...) -> String { String(format: L(key, table: T), arguments: args) }

/// Which family the plan syncs with. The joined board family is used by default (parity with Android and
/// web); a hand-typed id stays available as a fallback.
enum PlanSyncFamily {
    /// The id to prefill into the saved family id: the joined board family, only when nothing is saved yet.
    static func prefill(saved: String, joinedId: String?) -> String? {
        guard saved.prepareIsBlank, let joinedId, !joinedId.prepareIsBlank else { return nil }
        return joinedId
    }

    /// True when the user should be offered to switch to the joined family.
    static func offersJoined(saved: String, joinedId: String?) -> Bool {
        guard let joinedId, !joinedId.prepareIsBlank else { return false }
        return saved.trimmingCharacters(in: .whitespacesAndNewlines) != joinedId
    }

    /// Cleans a typed family id (trim, cap).
    static func clean(_ value: String) -> String {
        String(value.trimmingCharacters(in: .whitespacesAndNewlines).prefix(64))
    }

    /// One readable line for a contact: only what the user typed.
    static func contactLine(_ c: PlanContact) -> String {
        [c.name, c.phone, c.city].filter { !$0.prepareIsBlank }.joined(separator: " · ")
    }
}

/// Optional family plan sync. Uses the family joined on the board when there is one; the family id can
/// still be typed by hand. A downloaded family copy is shown first so the user chooses: keep mine or take
/// the family copy (never replaced silently, except when this phone has no plan yet).
struct PlanSyncSection: View {
    let store: PrepareStore
    let family: BoardFamilySync
    @Environment(NetworkMonitor.self) private var network

    @State private var busy = false
    @State private var message: String?
    @State private var remote: PlanSync.RemotePlan?
    @State private var manualOpen = false

    private var joined: BoardFamilyMembership? { family.membership }
    private var familyId: String { store.state.familyId }

    var body: some View {
        Section {
            if !PlanSync.isAvailable {
                Label {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(L("cloud.unavailable.title")).font(.subheadline.weight(.semibold))
                        Text(L("cloud.reason.notConfigured")).font(.caption).foregroundStyle(.secondary)
                    }
                } icon: {
                    Image(systemName: "icloud.slash")
                }
            } else {
                familyRows
                if !network.isOnline {
                    Label(P("sync.offline"), systemImage: "wifi.slash")
                        .font(.caption)
                        .foregroundStyle(IrisTheme.offline)
                }
                HStack(spacing: IrisTheme.spacing) {
                    Button { Task { await push() } } label: {
                        Label(P("sync.push"), systemImage: "icloud.and.arrow.up")
                            .frame(maxWidth: .infinity)
                    }
                    Button { Task { await pull() } } label: {
                        Label(P("sync.pull"), systemImage: "icloud.and.arrow.down")
                            .frame(maxWidth: .infinity)
                    }
                }
                .buttonStyle(.bordered)
                .disabled(busy || familyId.prepareIsBlank)
                if busy { ProgressView().frame(maxWidth: .infinity) }
                if let remote {
                    RemoteChoiceView(remote: remote, local: store.state.plan,
                                     adopt: { adopt(remote) }, keep: keep)
                }
                if let message {
                    Text(message).font(.footnote).foregroundStyle(.secondary)
                }
                if let last = PlanTime.parse(store.state.lastSyncedAt) {
                    Text(P("sync.last", last.formatted(date: .abbreviated, time: .shortened)))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        } header: {
            Text(P("sync.header"))
        } footer: {
            Text(P("sync.footer"))
        }
        .onAppear(perform: prefillFromBoard)
        .onChange(of: joined?.id) { _, _ in prefillFromBoard() }
    }

    // MARK: Family

    @ViewBuilder
    private var familyRows: some View {
        if let joined {
            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text(P("sync.family.joined", joined.name))
                        .font(.subheadline.weight(.semibold))
                    Text(verbatim: joined.id)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                }
            } icon: {
                Image(systemName: "person.3.fill")
            }
            .accessibilityElement(children: .combine)
            if PlanSyncFamily.offersJoined(saved: familyId, joinedId: joined.id) {
                if !familyId.prepareIsBlank {
                    Text(P("sync.family.other", familyId))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Button {
                    store.update { $0.familyId = joined.id }
                    remote = nil
                    message = nil
                } label: {
                    Label(P("sync.family.use"), systemImage: "arrow.triangle.2.circlepath")
                }
            }
            DisclosureGroup(P("sync.manual"), isExpanded: $manualOpen) {
                manualField
            }
        } else {
            Text(P("sync.family.none", L("tab.board")))
                .font(.caption)
                .foregroundStyle(.secondary)
            manualField
        }
    }

    private var manualField: some View {
        TextField(P("sync.familyId"), text: familyIdBinding)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .font(.body.monospaced())
    }

    private var familyIdBinding: Binding<String> {
        Binding(
            get: { store.state.familyId },
            set: { value in
                let cleaned = PlanSyncFamily.clean(value)
                guard cleaned != store.state.familyId else { return }
                store.update { $0.familyId = cleaned }
                remote = nil
            }
        )
    }

    private func prefillFromBoard() {
        if let id = PlanSyncFamily.prefill(saved: store.state.familyId, joinedId: joined?.id) {
            store.update { $0.familyId = id }
        }
    }

    // MARK: Actions

    private func push() async {
        busy = true
        defer { busy = false }
        remote = nil
        store.flush()
        let id = familyId
        let result = await PlanSync.push(familyId: id, plan: store.state.plan)
        if result == .pushed || result == .queued {
            store.update { $0.lastSyncedAt = PlanTime.now() }
        }
        message = Self.describe(result)
        if result == .remoteIsNewer, case .found(let copy) = await PlanSync.fetch(familyId: id) {
            // Show the newer family copy so the user can choose.
            remote = copy
            message = nil
        }
    }

    private func pull() async {
        busy = true
        defer { busy = false }
        remote = nil
        switch await PlanSync.fetch(familyId: familyId) {
        case .found(let copy):
            if store.state.plan.isEmpty {
                adopt(copy)
            } else {
                remote = copy
                message = nil
            }
        case .notFound(let result):
            message = Self.describe(result)
        }
    }

    private func adopt(_ copy: PlanSync.RemotePlan) {
        store.replacePlan(copy.plan)
        remote = nil
        message = P("sync.result.pulled")
    }

    private func keep() {
        remote = nil
        message = P("sync.result.kept")
    }

    static func describe(_ result: PlanSync.Result) -> String {
        switch result {
        case .pushed: return P("sync.result.pushed")
        case .queued: return P("sync.result.queued")
        case .pulled: return P("sync.result.pulled")
        case .localIsNewer: return P("sync.result.localNewer")
        case .remoteIsNewer: return P("sync.result.remoteNewer")
        case .nothingRemote: return P("sync.result.nothing")
        case .denied: return P("sync.result.denied")
        case .unavailable: return P("sync.result.unavailable")
        case .failed(let reason): return P("sync.result.failed", reason)
        }
    }
}

/// The downloaded family copy, how it relates to this phone's plan, and the two choices.
/// Remote text is shown verbatim as data.
private struct RemoteChoiceView: View {
    let remote: PlanSync.RemotePlan
    let local: HouseholdPlan
    let adopt: () -> Void
    let keep: () -> Void

    var body: some View {
        let relation = remote.freshness(comparedTo: local)
        let notSet = P("sync.remote.notSet")
        let date = PlanTime.parse(remote.t)?.formatted(date: .abbreviated, time: .shortened) ?? notSet
        let names = remote.plan.members.map(\.name).filter { !$0.prepareIsBlank }.joined(separator: ", ")
        let near = remote.plan.meeting(.nearHome).place
        let contact = PlanSyncFamily.contactLine(remote.plan.outOfArea)

        VStack(alignment: .leading, spacing: 8) {
            Text(P("sync.remote.title", date)).font(.subheadline.weight(.semibold))
            Text(P(Self.relationKey(relation)))
                .font(.caption)
                .foregroundStyle(relation == .remoteNewer ? IrisTheme.accent : .secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: "\(P("members.header")): \(names.isEmpty ? notSet : names)")
                Text(verbatim: "\(P("meeting.nearHome")): \(near.prepareIsBlank ? notSet : near)")
                Text(verbatim: "\(P("outOfArea.header")): \(contact.isEmpty ? notSet : contact)")
            }
            .font(.caption)
            HStack(spacing: IrisTheme.spacing) {
                if relation == .remoteNewer {
                    Button(P("sync.remote.adopt"), action: adopt).buttonStyle(.borderedProminent)
                } else {
                    Button(P("sync.remote.adopt"), action: adopt).buttonStyle(.bordered)
                }
                Button(P("sync.remote.keep"), action: keep).buttonStyle(.bordered)
            }
        }
        .padding(.vertical, 4)
    }

    static func relationKey(_ r: SyncFreshness) -> String {
        switch r {
        case .mine: return "sync.remote.mine"
        case .remoteNewer: return "sync.remote.newer"
        case .remoteOlder: return "sync.remote.older"
        }
    }
}
