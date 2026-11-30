/// SMS body helper (spec/codec/schema.json#/codec/sms). Non-normative (not covered by golden vectors).
public enum SMSBody {
    /// GSM-7 single-SMS budget.
    public static let budget = 160

    /// `<code> <ASCII-folded human line>`, the human line truncated with "..." so the total fits `budget`.
    public static func build(code: String, humanLine: String, budget: Int = SMSBody.budget) -> String {
        // After foldAscii only 0x20-0x7E and LF remain; collapse whitespace runs to one space and trim.
        var collapsed: [Character] = []
        for ch in Fold.foldAscii(humanLine) {
            let isWS = ch == " " || ch == "\n"
            if isWS {
                if let last = collapsed.last, last != " " { collapsed.append(" ") }
            } else {
                collapsed.append(ch)
            }
        }
        while collapsed.last == " " { collapsed.removeLast() }
        if collapsed.isEmpty { return code }
        let room = budget - code.count - 1
        if room <= 0 { return code }
        if collapsed.count <= room { return code + " " + String(collapsed) }
        var head = Array(collapsed.prefix(max(0, room - 3)))
        while head.last == " " { head.removeLast() }
        return code + " " + String(head) + "..."
    }
}
