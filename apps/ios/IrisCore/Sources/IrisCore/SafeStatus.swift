import Foundation

/// Prepared "I'm safe" status for the household's out-of-area contact (Prepare mode).
///
/// Parity with web `prepare/statusTemplate.ts` and Android `SafeTemplate`: state S, optional folded name and
/// people count, the time is the moment the caller passes (callers rebuild at tap time so it is current).
/// Location is never added. The body is `<code> <human line>` fitted to one GSM-7 SMS. Iris never sends it;
/// the app only pre-fills the system SMS composer.
public enum SafeStatus {
    public struct Built: Equatable, Sendable {
        public let fields: StatusFields
        public let code: String
        public let body: String
    }

    public static func fields(name: String, people: Int?, now: Date) -> StatusFields {
        let folded = Fold.foldName(name)
        let p = people.flatMap { (0...9).contains($0) ? $0 : nil }
        return StatusFields(state: .safe, people: p, needs: [], geohash: nil,
                            t: CodecTime.isoMinute(from: now), name: folded.isEmpty ? nil : folded)
    }

    /// Human line restating only the encoded fields, e.g. "Ayse: safe, 2 people".
    public static func humanLine(_ f: StatusFields, lang: Lang) -> String {
        let details = Board.describe(f, lang: lang, location: false)
        if let name = f.name { return "\(name): \(details)" }
        return details
    }

    public static func build(name: String, people: Int?, lang: Lang, now: Date = Date()) -> Result<Built, CodecError> {
        let f = fields(name: name, people: people, now: now)
        switch StatusEncoder.encode(f) {
        case let .failure(error):
            return .failure(error)
        case let .success(code):
            let body = StatusSMS.build(code: code, humanLine: humanLine(f, lang: lang)).body
            return .success(Built(fields: f, code: code, body: body))
        }
    }
}

/// How a family copy of shared data relates to this phone's copy (latest `t` wins).
/// Parity with web prepare `RemoteChoice`.
public enum SyncFreshness: String, Equatable, Sendable {
    /// The family copy is the one this user uploaded (and not older than the local one).
    case mine
    /// The family copy is newer than this phone's copy.
    case remoteNewer
    /// The family copy is the same age or older.
    case remoteOlder

    /// `remoteT` / `localT` are ISO timestamps; a missing or unparsable time counts as the oldest possible.
    public static func of(remoteT: String?, localT: String?, remoteIsMine: Bool) -> SyncFreshness {
        let r = remoteT.flatMap(CodecTime.epochSeconds) ?? 0
        let l = localT.flatMap(CodecTime.epochSeconds) ?? 0
        if remoteIsMine && r >= l { return .mine }
        return r > l ? .remoteNewer : .remoteOlder
    }
}
