import Foundation

/// A UTC calendar minute (the precision of the `T` field).
public struct UtcMinute: Equatable, Comparable, Sendable {
    public var year: Int
    public var month: Int
    public var day: Int
    public var hour: Int
    public var minute: Int

    public init(year: Int, month: Int, day: Int, hour: Int, minute: Int) {
        self.year = year
        self.month = month
        self.day = day
        self.hour = hour
        self.minute = minute
    }

    public static func < (a: UtcMinute, b: UtcMinute) -> Bool {
        (a.year, a.month, a.day, a.hour, a.minute) < (b.year, b.month, b.day, b.hour, b.minute)
    }

    /// Minutes since 1970-01-01T00:00Z.
    public var epochMinutes: Int {
        CodecTime.daysFromCivil(year, month, day) * 1440 + hour * 60 + minute
    }

    public var date: Date { Date(timeIntervalSince1970: TimeInterval(epochMinutes * 60)) }
}

/// Time helpers for the `T` field (yyMMddHHmm, UTC, years 2000-2099).
public enum CodecTime {
    static func isLeap(_ y: Int) -> Bool { (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 }

    public static func daysInMonth(_ year: Int, _ month: Int) -> Int {
        switch month {
        case 1, 3, 5, 7, 8, 10, 12: return 31
        case 4, 6, 9, 11: return 30
        case 2: return isLeap(year) ? 29 : 28
        default: return 0
        }
    }

    /// Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's algorithm).
    static func daysFromCivil(_ y0: Int, _ m: Int, _ d: Int) -> Int {
        let y = m <= 2 ? y0 - 1 : y0
        let era = (y >= 0 ? y : y - 399) / 400
        let yoe = y - era * 400
        let mp = (m + 9) % 12
        let doy = (153 * mp + 2) / 5 + d - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146097 + doe - 719468
    }

    static func civilFromDays(_ z0: Int) -> (Int, Int, Int) {
        let z = z0 + 719468
        let era = (z >= 0 ? z : z - 146096) / 146097
        let doe = z - era * 146097
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365
        let y = yoe + era * 400
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        let mp = (5 * doy + 2) / 153
        let d = doy - (153 * mp + 2) / 5 + 1
        let m = mp < 10 ? mp + 3 : mp - 9
        return (m <= 2 ? y + 1 : y, m, d)
    }

    static func minuteFromEpochMinutes(_ total: Int) -> UtcMinute {
        let days = Int((Double(total) / 1440).rounded(.down))
        let rem = total - days * 1440
        let (y, m, d) = civilFromDays(days)
        return UtcMinute(year: y, month: m, day: d, hour: rem / 60, minute: rem % 60)
    }

    static func validMinute(_ m: UtcMinute) -> Bool {
        m.year >= 2000 && m.year <= 2099 &&
            m.month >= 1 && m.month <= 12 &&
            m.day >= 1 && m.day <= daysInMonth(m.year, m.month) &&
            m.hour >= 0 && m.hour <= 23 &&
            m.minute >= 0 && m.minute <= 59
    }

    private static func digits(_ s: [UInt8], _ from: Int, _ count: Int) -> Int? {
        guard from + count <= s.count else { return nil }
        var v = 0
        for i in from..<(from + count) {
            let c = s[i]
            guard c >= 0x30 && c <= 0x39 else { return nil }
            v = v * 10 + Int(c - 0x30)
        }
        return v
    }

    /// Parsed ISO components: the UTC minute plus seconds (for finer comparisons).
    struct IsoParts {
        let minute: UtcMinute
        let second: Int
        /// Fractional seconds as a Double in [0, 1).
        let fraction: Double
    }

    /// Parse `YYYY-MM-DDTHH:mm[:ss[.f{1,9}]](Z|±HH:MM)`; validates the calendar and converts to UTC.
    /// Does not apply the 2000-2099 range.
    static func parseIsoParts(_ iso: String) -> IsoParts? {
        guard iso.unicodeScalars.allSatisfy({ $0.isASCII }) else { return nil }
        let s = Array(iso.utf8)
        func at(_ i: Int) -> UInt8? { i < s.count ? s[i] : nil }
        guard let year = digits(s, 0, 4), at(4) == 0x2D,
              let month = digits(s, 5, 2), at(7) == 0x2D,
              let day = digits(s, 8, 2), at(10) == 0x54,
              let hour = digits(s, 11, 2), at(13) == 0x3A,
              let minute = digits(s, 14, 2) else { return nil }
        var i = 16
        var second = 0
        var fraction = 0.0
        if at(i) == 0x3A {
            guard let sec = digits(s, i + 1, 2) else { return nil }
            second = sec
            i += 3
            if at(i) == 0x2E {
                var j = i + 1
                var fracDigits: [UInt8] = []
                while let c = at(j), c >= 0x30 && c <= 0x39 { fracDigits.append(c); j += 1 }
                guard (1...9).contains(fracDigits.count) else { return nil }
                fraction = Double("0." + String(decoding: fracDigits, as: UTF8.self)) ?? 0
                i = j
            }
        }
        var offsetMin = 0
        if at(i) == 0x5A { // Z
            i += 1
        } else if let sign = at(i), sign == 0x2B || sign == 0x2D {
            guard let oh = digits(s, i + 1, 2), at(i + 3) == 0x3A, let om = digits(s, i + 4, 2) else { return nil }
            guard oh <= 23, om <= 59 else { return nil }
            offsetMin = (sign == 0x2D ? -1 : 1) * (oh * 60 + om)
            i += 6
        } else {
            return nil
        }
        guard i == s.count else { return nil }
        guard second <= 59,
              month >= 1, month <= 12, day >= 1, day <= daysInMonth(year, month),
              hour <= 23, minute <= 59 else { return nil }
        let local = UtcMinute(year: year, month: month, day: day, hour: hour, minute: minute)
        let utc = minuteFromEpochMinutes(local.epochMinutes - offsetMin)
        return IsoParts(minute: utc, second: second, fraction: fraction)
    }

    /// Parse an ISO 8601 timestamp into a UTC minute (seconds truncated).
    /// Nil when malformed or outside 2000-2099 after conversion to UTC.
    public static func parseIsoToUtcMinute(_ iso: String) -> UtcMinute? {
        guard let p = parseIsoParts(iso), validMinute(p.minute) else { return nil }
        return p.minute
    }

    /// Seconds since epoch for an ISO timestamp (any year, sub-second precision). Used for board ordering.
    public static func epochSeconds(_ iso: String) -> Double? {
        guard let p = parseIsoParts(iso) else { return nil }
        return Double(p.minute.epochMinutes * 60 + p.second) + p.fraction
    }

    static func pad2(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }

    /// UTC minute -> `yyMMddHHmm`.
    public static func formatT(_ m: UtcMinute) -> String {
        pad2(m.year % 100) + pad2(m.month) + pad2(m.day) + pad2(m.hour) + pad2(m.minute)
    }

    /// `yyMMddHHmm` -> UTC minute; nil when not 10 digits or not a valid calendar minute.
    public static func parseT(_ t: String) -> UtcMinute? {
        let s = Array(t.utf8)
        guard s.count == 10, t.unicodeScalars.count == 10,
              let yy = digits(s, 0, 2), let mo = digits(s, 2, 2), let d = digits(s, 4, 2),
              let h = digits(s, 6, 2), let mi = digits(s, 8, 2) else { return nil }
        let m = UtcMinute(year: 2000 + yy, month: mo, day: d, hour: h, minute: mi)
        return validMinute(m) ? m : nil
    }

    /// UTC minute -> `YYYY-MM-DDTHH:mm:00Z`.
    public static func toIso(_ m: UtcMinute) -> String {
        "\(m.year)-\(pad2(m.month))-\(pad2(m.day))T\(pad2(m.hour)):\(pad2(m.minute)):00Z"
    }

    /// Date -> `YYYY-MM-DDTHH:mm:00Z` (UTC, seconds truncated). Convenience for composers.
    public static func isoMinute(from date: Date) -> String {
        let totalMinutes = Int((date.timeIntervalSince1970 / 60).rounded(.down))
        return toIso(minuteFromEpochMinutes(totalMinutes))
    }
}
