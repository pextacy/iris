import Foundation
import Observation
import IrisCore
#if canImport(FirebaseFirestore)
import FirebaseFirestore
#endif

/// Family group sync over Firestore (offline persistence is enabled by `FirestoreService`).
///
/// Data model (see firestore.rules):
/// - families/{familyId} {name, createdAt, members:[uid]}; the auto-generated id is the invite code.
/// - families/{familyId}/statuses/{personKey} {code, state, people?, injured?, building?, needs, geohash?, t, name,
///   updatedBy, updatedAt}.
///
/// Writes are queued by the SDK while offline and sent on reconnect. Incoming documents are DATA: each row
/// is rebuilt from its `code` by the deterministic codec (CRC checked); documents whose code does not decode
/// are ignored.
@MainActor
@Observable
final class BoardFamilySync {
    enum Phase: Equatable {
        /// Firebase not configured in this build (no GoogleService-Info.plist).
        case unavailable
        /// Configured, but not signed in yet (anonymous sign-in needs a connection once).
        case needsSignIn
        /// Signed in, not in a family.
        case idle
        /// Listening to a family board.
        case connected
    }

    enum PublishResult: Equatable {
        /// Saved on this device; Firestore sends it when online.
        case queued
        /// Confirmed by the server.
        case synced
        /// The server already has a newer status for this person (latest T wins).
        case keptNewer
        case failed(String)
    }

    private(set) var membership: BoardFamilyMembership?
    private(set) var remoteEntries: [BoardEntry] = []
    private(set) var memberCount: Int = 0
    /// True while local writes have not reached the server yet.
    private(set) var hasPendingWrites = false
    /// True when the last snapshot came from the on-device cache.
    private(set) var isFromCache = false
    /// Remote documents whose code did not decode (ignored).
    private(set) var ignoredRemote = 0
    private(set) var lastError: String?
    private(set) var lastPublish: PublishResult?
    private(set) var isWorking = false

    @ObservationIgnored var onMembershipChange: (() -> Void)?
    /// Listener restarts after an error (e.g. our create / join not yet applied on the server).
    @ObservationIgnored private var retryCount = 0
    @ObservationIgnored private var retryTask: Task<Void, Never>?

    #if canImport(FirebaseFirestore)
    @ObservationIgnored private var statusListener: ListenerRegistration?
    @ObservationIgnored private var familyListener: ListenerRegistration?
    #endif

    init() {}

    var phase: Phase {
        guard FirebaseBootstrap.shared.isConfigured else { return .unavailable }
        guard AuthService.shared.uid != nil else { return .needsSignIn }
        return membership == nil ? .idle : .connected
    }

    private var uid: String? { AuthService.shared.uid }

    /// Restore the saved membership and start listening if possible.
    func restore(_ saved: BoardFamilyMembership?) {
        membership = saved
        startListeningIfPossible()
    }

    /// Call when auth / network changes; (re)attaches listeners once signed in.
    func startListeningIfPossible() {
        #if canImport(FirebaseFirestore)
        guard let membership, statusListener == nil, uid != nil, let db = FirestoreService.shared.db else { return }
        let familyRef = db.collection("families").document(membership.id)
        familyListener = familyRef.addSnapshotListener { [weak self] snap, error in
            Task { @MainActor in self?.handleFamily(snap, error) }
        }
        statusListener = familyRef.collection("statuses")
            .addSnapshotListener(includeMetadataChanges: true) { [weak self] snap, error in
                Task { @MainActor in self?.handleStatuses(snap, error) }
            }
        #endif
    }

    private func detachListeners() {
        #if canImport(FirebaseFirestore)
        statusListener?.remove()
        familyListener?.remove()
        statusListener = nil
        familyListener = nil
        #endif
    }

    private func stopListening() {
        detachListeners()
        retryTask?.cancel()
        retryTask = nil
        retryCount = 0
        remoteEntries = []
        memberCount = 0
        hasPendingWrites = false
        ignoredRemote = 0
    }

    // MARK: Create / join / leave

    /// Create a family with an auto-generated id (the invite code). Works offline: the write is queued.
    func createFamily(name rawName: String) {
        let name = String(rawName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        guard !name.isEmpty else { return }
        #if canImport(FirebaseFirestore)
        guard let uid, let db = FirestoreService.shared.db else {
            lastError = L("family.error.signIn", table: "FeatureBoard")
            return
        }
        let ref = db.collection("families").document()
        let data: [String: Any] = ["name": name, "createdAt": FieldValue.serverTimestamp(), "members": [uid]]
        isWorking = true
        ref.setData(data) { [weak self] error in
            Task { @MainActor in
                guard let self else { return }
                self.isWorking = false
                if let error { self.lastError = error.localizedDescription }
            }
        }
        // Queued locally; switch immediately so the board works offline.
        setMembership(BoardFamilyMembership(id: ref.documentID, name: name, joinedAt: Date()))
        #endif
    }

    /// Join with an invite code: adds exactly our own uid to `members` (the only change rules allow).
    func joinFamily(code rawCode: String) {
        let code = Self.normalizeInviteCode(rawCode)
        guard Self.isPlausibleInviteCode(code) else {
            lastError = L("family.error.badCode", table: "FeatureBoard")
            return
        }
        #if canImport(FirebaseFirestore)
        guard let uid, let db = FirestoreService.shared.db else {
            lastError = L("family.error.signIn", table: "FeatureBoard")
            return
        }
        let ref = db.collection("families").document(code)
        isWorking = true
        ref.updateData(["members": FieldValue.arrayUnion([uid])]) { [weak self] error in
            Task { @MainActor in
                guard let self else { return }
                self.isWorking = false
                guard self.membership?.id == code else { return }
                if let error {
                    // Unknown code or rejected: leave the family again.
                    let message = Self.isNotFoundOrDenied(error)
                        ? L("family.error.joinFailed", table: "FeatureBoard")
                        : error.localizedDescription
                    self.setMembership(nil)
                    self.lastError = message
                } else {
                    self.startListeningIfPossible()
                }
            }
        }
        // Listening starts once the server accepted the join (a non-member cannot read the family).
        setMembership(BoardFamilyMembership(id: code, name: L("family.joining", table: "FeatureBoard"), joinedAt: Date()),
                      listen: false)
        #endif
    }

    /// Leave the family: removes our uid, or deletes the family when we are the last member.
    func leaveFamily() {
        guard let membership else { return }
        #if canImport(FirebaseFirestore)
        if let uid, let db = FirestoreService.shared.db {
            let ref = db.collection("families").document(membership.id)
            // Only when the listener confirmed we are the last member (rules: delete needs members.size() == 1).
            // An unknown count (0: no snapshot yet, e.g. offline) removes just our uid, like the web desk.
            if memberCount == 1 {
                ref.delete { _ in }
            } else {
                ref.updateData(["members": FieldValue.arrayRemove([uid])]) { _ in }
            }
        }
        #endif
        setMembership(nil)
    }

    private func setMembership(_ m: BoardFamilyMembership?, listen: Bool = true) {
        stopListening()
        membership = m
        lastPublish = nil
        lastError = nil
        onMembershipChange?()
        if listen { startListeningIfPossible() }
    }

    /// Listeners stop after an error. Retry with backoff (2, 4, 8 ... 64 s) before reporting no access.
    private func handleListenError(_ error: Error) {
        detachListeners()
        guard membership != nil else { return }
        if retryCount < 6 {
            let delay = UInt64(1 << (retryCount + 1))
            retryCount += 1
            retryTask?.cancel()
            retryTask = Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: delay * 1_000_000_000)
                guard !Task.isCancelled else { return }
                self?.startListeningIfPossible()
            }
        } else {
            lastError = Self.isNotFoundOrDenied(error)
                ? L("family.error.noAccess", table: "FeatureBoard")
                : error.localizedDescription
        }
    }

    // MARK: Publish

    /// Write a status to families/{id}/statuses/{personKey}. Latest T wins on the server: an older `t` is
    /// rejected with PERMISSION_DENIED, which we report as "kept the newer status", not as an error.
    func publish(_ entry: BoardEntry, isMine: Bool) {
        guard let membership else { return }
        #if canImport(FirebaseFirestore)
        guard let uid, let db = FirestoreService.shared.db else {
            lastPublish = .failed(L("family.error.signIn", table: "FeatureBoard"))
            return
        }
        // Unnamed own statuses use a stable per-user id so each update replaces the previous one.
        let docId = (isMine && entry.personKey.hasPrefix("anon-")) ? "u-\(uid)" : entry.personKey
        let ref = db.collection("families").document(membership.id).collection("statuses").document(docId)
        lastPublish = .queued
        ref.setData(Self.firestoreData(entry, uid: uid)) { [weak self] error in
            Task { @MainActor in
                guard let self else { return }
                if let error {
                    self.lastPublish = Self.isPermissionDenied(error) ? .keptNewer : .failed(error.localizedDescription)
                } else {
                    self.lastPublish = .synced
                }
            }
        }
        #endif
    }

    /// Firestore document for a status. Only the fields allowed by firestore.rules; integers as Int;
    /// unknown optional fields and geohash are left out (never null).
    static func firestoreData(_ e: BoardEntry, uid: String) -> [String: Any] {
        var d: [String: Any] = [
            "code": e.code,
            "state": e.state.rawValue,
            "needs": Need.canonical(e.needs).map(\.rawValue).joined(),
            "t": e.t,
            "name": e.name ?? "",
            "updatedBy": uid,
        ]
        if let p = e.people { d["people"] = p }
        if let j = e.injured { d["injured"] = j }
        if let b = e.building { d["building"] = b }
        if let g = e.geohash, !g.isEmpty { d["geohash"] = g }
        #if canImport(FirebaseFirestore)
        d["updatedAt"] = FieldValue.serverTimestamp()
        #endif
        return d
    }

    // MARK: Snapshots

    #if canImport(FirebaseFirestore)
    private func handleFamily(_ snap: DocumentSnapshot?, _ error: Error?) {
        if let error {
            handleListenError(error)
            return
        }
        guard let snap, let data = snap.data(), var m = membership, m.id == snap.documentID else { return }
        if let name = data["name"] as? String, !name.isEmpty, name != m.name {
            m.name = String(name.prefix(60))
            membership = m
            onMembershipChange?()
        }
        memberCount = (data["members"] as? [Any])?.count ?? memberCount
    }

    private func handleStatuses(_ snap: QuerySnapshot?, _ error: Error?) {
        if let error {
            handleListenError(error)
            return
        }
        guard let snap else { return }
        retryCount = 0
        hasPendingWrites = snap.metadata.hasPendingWrites
        isFromCache = snap.metadata.isFromCache
        var rows: [BoardEntry] = []
        var ignored = 0
        for doc in snap.documents {
            if let e = Self.entry(fromDocument: doc.documentID, data: doc.data()) { rows.append(e) } else { ignored += 1 }
        }
        remoteEntries = Board.merge([], rows)
        ignoredRemote = ignored
        lastError = nil
    }
    #endif

    /// Rebuild a row from a Firestore document; the code is the source of truth (CRC checked).
    static func entry(fromDocument docId: String, data: [String: Any]) -> BoardEntry? {
        guard let code = data["code"] as? String, code.utf8.count <= 160,
              case let .success(decoded) = StatusDecoder.decode(code) else { return nil }
        var e = Board.entry(from: decoded.fields, code: decoded.code, origin: .firestore)
        // Unnamed rows keep their document id so one person's updates stay on one row.
        if e.name == nil { e.personKey = docId }
        e.updatedBy = data["updatedBy"] as? String
        #if canImport(FirebaseFirestore)
        if let ts = data["updatedAt"] as? Timestamp {
            e.updatedAt = ISO8601DateFormatter().string(from: ts.dateValue())
        }
        #endif
        return e
    }

    // MARK: Helpers

    /// Firestore auto ids are 20 chars of [A-Za-z0-9]. Accept pasted text with spaces / an iris link around it:
    /// `iris://family?family=<id>`, `iris://family?id=<id>` or `iris://family/<id>` (parity with Android BoardLinks).
    static func normalizeInviteCode(_ raw: String) -> String {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let comps = URLComponents(string: s), comps.scheme?.lowercased() == BoardInbox.scheme {
            let items = comps.queryItems ?? []
            if let v = items.first(where: { $0.name == "family" })?.value ?? items.first(where: { $0.name == "id" })?.value {
                s = v
            } else if comps.host?.lowercased() == "family" {
                // iris://family/<id>: the id is the path (never the scheme or host).
                s = comps.path.removingPercentEncoding ?? comps.path
            }
        }
        return s.filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
    }

    static func isPlausibleInviteCode(_ code: String) -> Bool {
        (16...40).contains(code.count)
    }

    static func inviteLink(_ id: String) -> String { "\(BoardInbox.scheme)://family?family=\(id)" }

    /// gRPC codes used by Firestore: 5 NOT_FOUND, 7 PERMISSION_DENIED.
    static func isPermissionDenied(_ error: Error) -> Bool {
        let ns = error as NSError
        #if canImport(FirebaseFirestore)
        return ns.domain == FirestoreErrorDomain && ns.code == 7
        #else
        return ns.code == 7
        #endif
    }

    static func isNotFoundOrDenied(_ error: Error) -> Bool {
        let ns = error as NSError
        #if canImport(FirebaseFirestore)
        return ns.domain == FirestoreErrorDomain && (ns.code == 5 || ns.code == 7)
        #else
        return ns.code == 5 || ns.code == 7
        #endif
    }
}
