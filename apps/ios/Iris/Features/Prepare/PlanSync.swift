import Foundation
import IrisCore
#if canImport(FirebaseFirestore)
import FirebaseFirestore
#endif

/// Optional sync of the household plan to the family: `families/{familyId}/plan/household`.
///
/// Document (same as Android and web): `{members:[{name,phone,notes}], meetingPoints:[{kind,place,notes}],
/// outOfArea:{name,phone,city}, inCity:{name,phone,city}, t (UTC ISO), updatedBy (uid),
/// updatedAt (server timestamp)}`. Latest `t` wins, like the family board. The go-bag checklist
/// stays on the phone. Every call degrades to `.unavailable` when Firebase is missing or the user
/// is not signed in; nothing here can crash the offline app.
@MainActor
enum PlanSync {
    enum Result: Equatable {
        case pushed
        /// Saved in the local Firestore cache; it uploads when a connection appears.
        case queued
        case pulled(HouseholdPlan)
        /// The family copy is the same age or older than this phone's plan.
        case localIsNewer
        /// The family copy is newer than this phone's plan: push refused, pull to see it.
        case remoteIsNewer
        case nothingRemote
        /// Not a member of that family, or the rules do not allow plan sync.
        case denied
        case unavailable
        case failed(String)
    }

    static var isAvailable: Bool { FirebaseBootstrap.shared.isConfigured }

    private static let families = "families"
    private static let planCollection = "plan"
    private static let planDoc = "household"
    private static let maxMembers = 20
    private static let readTimeout: TimeInterval = 8
    /// Offline writes never get a server ack; after this the write counts as queued locally.
    private static let writeAckTimeout: TimeInterval = 4

    /// Uploads `plan` unless the family copy is newer.
    static func push(familyId: String, plan: HouseholdPlan) async -> Result {
        let id = familyId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else { return .failed("no family id") }
        guard isValidDocumentId(id) else { return .failed("bad family id") }
        #if canImport(FirebaseFirestore)
        guard let db = FirestoreService.shared.db else { return .unavailable }
        await AuthService.shared.signInAnonymouslyIfNeeded()
        guard let uid = AuthService.shared.uid else { return .unavailable }
        let ref = db.collection(families).document(id).collection(planCollection).document(planDoc)
        let t = plan.updatedAt ?? PlanTime.now()

        switch await read(ref) {
        case .failure(let error):
            // Offline reads time out: still queue the write, the rules will decide on upload.
            if case .timeout = error {} else { return map(error) }
        case .success(let snap):
            if let snap, snap.exists,
               let remoteT = PlanTime.parse(snap.get("t") as? String),
               let localT = PlanTime.parse(t), remoteT > localT {
                return .remoteIsNewer
            }
        }
        return await write(ref, data: document(plan, t: t, uid: uid))
        #else
        return .unavailable
        #endif
    }

    /// Downloads the family plan; returns `.pulled` only when it is newer than `local`.
    static func pull(familyId: String, local: HouseholdPlan) async -> Result {
        let id = familyId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else { return .failed("no family id") }
        guard isValidDocumentId(id) else { return .failed("bad family id") }
        #if canImport(FirebaseFirestore)
        guard let db = FirestoreService.shared.db else { return .unavailable }
        await AuthService.shared.signInAnonymouslyIfNeeded()
        guard AuthService.shared.uid != nil else { return .unavailable }
        let ref = db.collection(families).document(id).collection(planCollection).document(planDoc)
        switch await read(ref) {
        case .failure(let error):
            return map(error)
        case .success(let snap):
            guard let snap, snap.exists, let data = snap.data() else { return .nothingRemote }
            let remote = plan(from: data)
            let remoteT = PlanTime.parse(remote.updatedAt)
            let localT = PlanTime.parse(local.updatedAt)
            if localT == nil || local.isEmpty || (remoteT != nil && remoteT! > localT!) {
                return .pulled(remote)
            }
            return .localIsNewer
        }
        #else
        return .unavailable
        #endif
    }

    /// The family copy as downloaded, with who uploaded it. Shown in the keep-mine / take-family-copy choice.
    struct RemotePlan: Equatable {
        let plan: HouseholdPlan
        /// UTC ISO `t` of the family copy.
        var t: String? { plan.updatedAt }
        /// True when this user uploaded the family copy.
        let mine: Bool

        func freshness(comparedTo local: HouseholdPlan) -> SyncFreshness {
            SyncFreshness.of(remoteT: t, localT: local.updatedAt, remoteIsMine: mine)
        }
    }

    enum FetchResult: Equatable {
        case found(RemotePlan)
        /// Nothing found, or why the read did not work (`.nothingRemote`, `.denied`, `.unavailable`, `.failed`).
        case notFound(Result)
    }

    /// Downloads the family copy whatever its age, so the user can choose (parity with web RemoteChoice).
    static func fetch(familyId: String) async -> FetchResult {
        let id = familyId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else { return .notFound(.failed("no family id")) }
        guard isValidDocumentId(id) else { return .notFound(.failed("bad family id")) }
        #if canImport(FirebaseFirestore)
        guard let db = FirestoreService.shared.db else { return .notFound(.unavailable) }
        await AuthService.shared.signInAnonymouslyIfNeeded()
        guard let uid = AuthService.shared.uid else { return .notFound(.unavailable) }
        let ref = db.collection(families).document(id).collection(planCollection).document(planDoc)
        switch await read(ref) {
        case .failure(let error):
            return .notFound(map(error))
        case .success(let snap):
            guard let snap, snap.exists, let data = snap.data() else { return .notFound(.nothingRemote) }
            return .found(remotePlan(from: data, uid: uid))
        }
        #else
        return .notFound(.unavailable)
        #endif
    }

    /// Parses a synced document into the remote copy; `mine` when `updatedBy` is this user.
    static func remotePlan(from data: [String: Any], uid: String?) -> RemotePlan {
        let by = data["updatedBy"] as? String
        return RemotePlan(plan: plan(from: data), mine: uid != nil && by == uid)
    }

    /// Firestore document ids cannot contain "/" and cannot be "." or "..".
    private static func isValidDocumentId(_ id: String) -> Bool {
        id.count <= 128 && !id.contains("/") && id != "." && id != ".."
    }

    #if canImport(FirebaseFirestore)
    private enum SyncError: Error {
        case timeout
        case firestore(NSError)
    }

    nonisolated private static func map(_ error: SyncError) -> Result {
        switch error {
        case .timeout:
            return .failed("timeout")
        case .firestore(let ns):
            // gRPC status codes used by FirestoreErrorDomain: 7 = PERMISSION_DENIED, 14 = UNAVAILABLE.
            if ns.domain == FirestoreErrorDomain {
                if ns.code == 7 { return .denied }
                if ns.code == 14 { return .unavailable }
            }
            return .failed(ns.localizedDescription)
        }
    }

    private static func read(_ ref: DocumentReference) async -> Swift.Result<DocumentSnapshot?, SyncError> {
        await withCheckedContinuation { (cont: CheckedContinuation<Swift.Result<DocumentSnapshot?, SyncError>, Never>) in
            let once = ResumeOnce(cont)
            ref.getDocument(source: .default) { snap, error in
                if let error { once.resume(.failure(.firestore(error as NSError))) }
                else { once.resume(.success(snap)) }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + readTimeout) {
                once.resume(.failure(.timeout))
            }
        }
    }

    private static func write(_ ref: DocumentReference, data: [String: Any]) async -> Result {
        await withCheckedContinuation { (cont: CheckedContinuation<Result, Never>) in
            let once = ResumeOnce(cont)
            ref.setData(data) { error in
                if let error { once.resume(map(.firestore(error as NSError))) }
                else { once.resume(.pushed) }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + writeAckTimeout) {
                once.resume(.queued)
            }
        }
    }

    private static func document(_ plan: HouseholdPlan, t: String, uid: String) -> [String: Any] {
        [
            "members": plan.members.filter { !$0.isEmpty }.prefix(maxMembers).map {
                ["name": $0.name.prepareCapped(60), "phone": $0.phone.prepareCapped(30), "notes": $0.notes.prepareCapped(200)]
            },
            "meetingPoints": plan.meetingPoints.map {
                ["kind": $0.kind.rawValue, "place": $0.place.prepareCapped(200), "notes": $0.notes.prepareCapped(200)]
            },
            "outOfArea": contact(plan.outOfArea),
            "inCity": contact(plan.inCity),
            "t": t,
            "updatedBy": uid,
            "updatedAt": FieldValue.serverTimestamp(),
        ]
    }

    private static func contact(_ c: PlanContact) -> [String: Any] {
        ["name": c.name.prepareCapped(60), "phone": c.phone.prepareCapped(30), "city": c.city.prepareCapped(60)]
    }
    #endif

    /// Parses a synced plan document. Unknown or malformed parts become empty, never a crash.
    static func plan(from data: [String: Any]) -> HouseholdPlan {
        func str(_ map: [String: Any], _ key: String) -> String { (map[key] as? String) ?? "" }
        let members: [PlanMember] = ((data["members"] as? [Any]) ?? []).compactMap { item in
            guard let m = item as? [String: Any] else { return nil }
            return PlanMember(name: str(m, "name"), phone: str(m, "phone"), notes: str(m, "notes"))
        }
        let points: [MeetingPoint] = ((data["meetingPoints"] as? [Any]) ?? []).compactMap { item in
            guard let m = item as? [String: Any],
                  let kind = MeetingKind(rawValue: str(m, "kind")) else { return nil }
            return MeetingPoint(kind: kind, place: str(m, "place"), notes: str(m, "notes"))
        }
        func contact(_ value: Any?) -> PlanContact {
            guard let m = value as? [String: Any] else { return PlanContact() }
            return PlanContact(name: str(m, "name"), phone: str(m, "phone"), city: str(m, "city"))
        }
        return HouseholdPlan(
            members: Array(members.prefix(maxMembers)),
            meetingPoints: MeetingKind.allCases.map { k in points.first { $0.kind == k } ?? MeetingPoint(kind: k) },
            outOfArea: contact(data["outOfArea"]),
            inCity: contact(data["inCity"]),
            updatedAt: data["t"] as? String
        )
    }
}

/// Resumes a continuation exactly once (a completion handler racing a timeout).
private final class ResumeOnce<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<T, Never>?

    init(_ continuation: CheckedContinuation<T, Never>) {
        self.continuation = continuation
    }

    func resume(_ value: T) {
        lock.lock()
        let c = continuation
        continuation = nil
        lock.unlock()
        c?.resume(returning: value)
    }
}
