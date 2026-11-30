import Foundation

/// Status state letter (spec/codec/schema.json#/$defs/StatusState).
public enum StatusState: String, Codable, CaseIterable, Sendable {
    case safe = "S"
    case needHelp = "H"
    case trapped = "T"
    case injured = "I"
    case unknown = "U"

    /// Board urgency rank, most urgent first: T, I, H, U, S.
    public var urgencyRank: Int {
        switch self {
        case .trapped: return 0
        case .injured: return 1
        case .needHelp: return 2
        case .unknown: return 3
        case .safe: return 4
        }
    }
}

/// Need letter. Canonical order is the declaration order W, F, M, X, C, E.
public enum Need: String, Codable, CaseIterable, Sendable {
    case water = "W"
    case food = "F"
    case medicine = "M"
    case shelter = "X"
    case charging = "C"
    case rescue = "E"

    /// Dedupe and sort into canonical order W, F, M, X, C, E.
    public static func canonical<S: Sequence>(_ needs: S) -> [Need] where S.Element == Need {
        let set = Set(needs)
        return Need.allCases.filter { set.contains($0) }
    }
}

/// Building condition: 0 ok, 1 damaged, 2 collapsed, 3 we are outside.
public enum BuildingState: Int, Codable, CaseIterable, Sendable {
    case ok = 0
    case damaged = 1
    case collapsed = 2
    case outside = 3
}

/// Structured status fields: what the model fills, the validator checks, and the codec encodes.
/// `people`, `injured`, `building` are plain Ints so out-of-range values can be represented and rejected.
public struct StatusFields: Codable, Equatable, Sendable {
    public var state: StatusState
    /// People with me, 0-9.
    public var people: Int?
    /// Injured with me, 0-9.
    public var injured: Int?
    /// 0-3, see `BuildingState`.
    public var building: Int?
    public var needs: [Need]
    /// Lowercase 7-char geohash; only when the user added location.
    public var geohash: String?
    /// UTC ISO time. Decoded form is always `YYYY-MM-DDTHH:mm:00Z`.
    public var t: String
    /// ASCII-folded name, max 12 chars.
    public var name: String?

    public init(
        state: StatusState,
        people: Int? = nil,
        injured: Int? = nil,
        building: Int? = nil,
        needs: [Need] = [],
        geohash: String? = nil,
        t: String,
        name: String? = nil
    ) {
        self.state = state
        self.people = people
        self.injured = injured
        self.building = building
        self.needs = needs
        self.geohash = geohash
        self.t = t
        self.name = name
    }

    public var buildingState: BuildingState? { building.flatMap(BuildingState.init(rawValue:)) }

    enum CodingKeys: String, CodingKey { case state, people, injured, building, needs, geohash, t, name }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = try c.decode(StatusState.self, forKey: .state)
        people = try c.decodeIfPresent(Int.self, forKey: .people)
        injured = try c.decodeIfPresent(Int.self, forKey: .injured)
        building = try c.decodeIfPresent(Int.self, forKey: .building)
        needs = try c.decodeIfPresent([Need].self, forKey: .needs) ?? []
        geohash = try c.decodeIfPresent(String.self, forKey: .geohash)
        t = try c.decode(String.self, forKey: .t)
        name = try c.decodeIfPresent(String.self, forKey: .name)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(state, forKey: .state)
        try c.encodeIfPresent(people, forKey: .people)
        try c.encodeIfPresent(injured, forKey: .injured)
        try c.encodeIfPresent(building, forKey: .building)
        try c.encode(needs, forKey: .needs)
        try c.encodeIfPresent(geohash, forKey: .geohash)
        try c.encode(t, forKey: .t)
        try c.encodeIfPresent(name, forKey: .name)
    }
}

/// Codec error codes (spec/codec/schema.json#/errors).
public enum CodecErrorCode: String, Codable, Sendable {
    case notFound = "NOT_FOUND"
    case unknownVersion = "UNKNOWN_VERSION"
    case malformed = "MALFORMED"
    case badCrc = "BAD_CRC"
    case missingField = "MISSING_FIELD"
    case badState = "BAD_STATE"
    case outOfRange = "OUT_OF_RANGE"
    case badNeeds = "BAD_NEEDS"
    case badGeohash = "BAD_GEOHASH"
    case badTime = "BAD_TIME"
    case badName = "BAD_NAME"
}

public struct CodecError: Error, Equatable, Sendable, CustomStringConvertible {
    public let code: CodecErrorCode
    /// Field name for encoder errors ("state", "people", ..., "code"); nil for decoder errors.
    public let field: String?
    public let message: String

    public init(_ code: CodecErrorCode, field: String? = nil, _ message: String) {
        self.code = code
        self.field = field
        self.message = message
    }

    public var description: String { "\(code.rawValue): \(message)" }
}

/// A successfully decoded status code.
public struct DecodedStatus: Equatable, Sendable {
    /// Decoded fields; absent optional fields are nil.
    public let fields: StatusFields
    /// Canonical re-encoding (uppercase tags, lowercase geohash, received name case).
    public let code: String
}
