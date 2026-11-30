import Foundation

/// Household emergency plan, stored on the phone (`PrepareStore`) and optionally synced to the
/// family (`PlanSync`). Every field is free text typed by the user; Iris never fills it in.
///
/// Shape matches the Android and web Prepare features so a plan synced through
/// `families/{familyId}/plan/household` reads the same on every platform.
struct HouseholdPlan: Codable, Equatable {
    var members: [PlanMember] = []
    var meetingPoints: [MeetingPoint] = MeetingKind.allCases.map { MeetingPoint(kind: $0) }
    /// Out-of-area contact (bölge dışı bağlantı kişisi): everyone reports to this person by SMS.
    var outOfArea = PlanContact()
    /// In-city support person (şehir içi destek kişisi).
    var inCity = PlanContact()
    /// UTC ISO `YYYY-MM-DDTHH:MM:SSZ` of the last plan edit (latest wins when syncing).
    var updatedAt: String?

    func meeting(_ kind: MeetingKind) -> MeetingPoint {
        meetingPoints.first { $0.kind == kind } ?? MeetingPoint(kind: kind)
    }

    mutating func setMeeting(_ point: MeetingPoint) {
        if let i = meetingPoints.firstIndex(where: { $0.kind == point.kind }) {
            meetingPoints[i] = point
        } else {
            meetingPoints.append(point)
        }
    }

    var isEmpty: Bool {
        members.isEmpty && meetingPoints.allSatisfy(\.isEmpty) && outOfArea.isEmpty && inCity.isEmpty
    }

    /// Plan parts with something typed in: members, meeting points, out-of-area, in-city (0...4).
    var filledParts: Int {
        [!members.isEmpty, meetingPoints.contains { !$0.isEmpty }, !outOfArea.isEmpty, !inCity.isEmpty]
            .filter { $0 }.count
    }

    static let partCount = 4

    init(members: [PlanMember] = [],
         meetingPoints: [MeetingPoint] = MeetingKind.allCases.map { MeetingPoint(kind: $0) },
         outOfArea: PlanContact = PlanContact(),
         inCity: PlanContact = PlanContact(),
         updatedAt: String? = nil) {
        self.members = members
        self.meetingPoints = meetingPoints
        self.outOfArea = outOfArea
        self.inCity = inCity
        self.updatedAt = updatedAt
    }

    // Tolerant decoding: a missing key never discards the whole saved plan.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        members = (try? c.decodeIfPresent([PlanMember].self, forKey: .members)) ?? []
        let points = (try? c.decodeIfPresent([MeetingPoint].self, forKey: .meetingPoints)) ?? []
        meetingPoints = MeetingKind.allCases.map { k in points.first { $0.kind == k } ?? MeetingPoint(kind: k) }
        outOfArea = (try? c.decodeIfPresent(PlanContact.self, forKey: .outOfArea)) ?? PlanContact()
        inCity = (try? c.decodeIfPresent(PlanContact.self, forKey: .inCity)) ?? PlanContact()
        updatedAt = try? c.decodeIfPresent(String.self, forKey: .updatedAt)
    }
}

struct PlanMember: Codable, Equatable, Identifiable {
    var id: String = UUID().uuidString
    var name: String = ""
    var phone: String = ""
    /// Needs the household should remember (medication, mobility aid, pet...). Typed by the user.
    var notes: String = ""

    var isEmpty: Bool { name.prepareIsBlank && phone.prepareIsBlank && notes.prepareIsBlank }
}

/// Raw values match Android's `MeetingKind` enum names (used in the synced document).
enum MeetingKind: String, Codable, CaseIterable, Identifiable {
    case nearHome = "NEAR_HOME"
    case outsideArea = "OUTSIDE_AREA"
    case assemblyArea = "ASSEMBLY_AREA"

    var id: String { rawValue }

    var titleKey: String {
        switch self {
        case .nearHome: return "meeting.nearHome"
        case .outsideArea: return "meeting.outsideArea"
        case .assemblyArea: return "meeting.assembly"
        }
    }

    var symbol: String {
        switch self {
        case .nearHome: return "house.fill"
        case .outsideArea: return "map.fill"
        case .assemblyArea: return "person.3.sequence.fill"
        }
    }
}

struct MeetingPoint: Codable, Equatable, Identifiable {
    var kind: MeetingKind
    var place: String = ""
    var notes: String = ""

    var id: String { kind.rawValue }
    var isEmpty: Bool { place.prepareIsBlank && notes.prepareIsBlank }
}

struct PlanContact: Codable, Equatable {
    var name: String = ""
    var phone: String = ""
    var city: String = ""

    var isEmpty: Bool { name.prepareIsBlank && phone.prepareIsBlank && city.prepareIsBlank }
}

/// An item the user added to the go-bag themselves (shown as "added by you", never as guide content).
struct CustomItem: Codable, Equatable, Identifiable {
    var id: String = UUID().uuidString
    var text: String
}

/// Everything Prepare stores locally.
struct PrepareState: Codable, Equatable {
    var plan = HouseholdPlan()
    /// Packed go-bag item ids (guide items: `<passageId>:<hash>`, custom items: their id).
    var packed: Set<String> = []
    var customItems: [CustomItem] = []
    /// Optional family id used for plan sync (the family invite id).
    var familyId: String = ""
    /// UTC ISO time of the last successful push or pull.
    var lastSyncedAt: String?

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        plan = (try? c.decodeIfPresent(HouseholdPlan.self, forKey: .plan)) ?? HouseholdPlan()
        packed = (try? c.decodeIfPresent(Set<String>.self, forKey: .packed)) ?? []
        customItems = (try? c.decodeIfPresent([CustomItem].self, forKey: .customItems)) ?? []
        familyId = (try? c.decodeIfPresent(String.self, forKey: .familyId)) ?? ""
        lastSyncedAt = try? c.decodeIfPresent(String.self, forKey: .lastSyncedAt)
    }
}

/// UTC ISO helpers in the exact form the Firestore rules accept (`2026-11-18T16:05:00Z`).
enum PlanTime {
    private static let formatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        f.timeZone = TimeZone(identifier: "UTC")
        return f
    }()

    private static let fractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        f.timeZone = TimeZone(identifier: "UTC")
        return f
    }()

    static func now() -> String { formatter.string(from: Date()) }

    static func parse(_ value: String?) -> Date? {
        guard let value, !value.isEmpty else { return nil }
        return formatter.date(from: value) ?? fractional.date(from: value)
    }
}

extension String {
    var prepareIsBlank: Bool { trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Prefix of at most `n` characters (used to cap synced fields).
    func prepareCapped(_ n: Int) -> String { String(prefix(n)) }
}

// MARK: - Tolerant decoding
// A saved or synced item missing a field (older app version, another platform) keeps its other fields
// instead of failing and discarding the whole array it lives in. Defined in extensions so the
// memberwise initialisers stay available.

extension PlanMember {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.decodeIfPresent(String.self, forKey: .id)) ?? UUID().uuidString
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
        phone = (try? c.decodeIfPresent(String.self, forKey: .phone)) ?? ""
        notes = (try? c.decodeIfPresent(String.self, forKey: .notes)) ?? ""
    }
}

extension MeetingPoint {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // The kind is the identity of a point: without a known kind the point is unusable.
        kind = try c.decode(MeetingKind.self, forKey: .kind)
        place = (try? c.decodeIfPresent(String.self, forKey: .place)) ?? ""
        notes = (try? c.decodeIfPresent(String.self, forKey: .notes)) ?? ""
    }
}

extension PlanContact {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
        phone = (try? c.decodeIfPresent(String.self, forKey: .phone)) ?? ""
        city = (try? c.decodeIfPresent(String.self, forKey: .city)) ?? ""
    }
}
