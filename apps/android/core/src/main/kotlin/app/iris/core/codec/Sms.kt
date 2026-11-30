package app.iris.core.codec

/** GSM-7 single-SMS budget. */
const val SMS_BUDGET: Int = 160

private val WS_RUN = Regex("\\s+")

/**
 * Build the SMS body handed to the system composer: `<code> <human line>`.
 * The human line is ASCII-folded and truncated with "..." so the whole body fits one SMS (160 chars).
 * Non-normative helper (not covered by golden vectors); mirrors buildSmsBody in packages/core.
 */
fun buildSmsBody(code: String, humanLine: String, budget: Int = SMS_BUDGET): String {
    // After foldAscii only 0x20-0x7E and LF remain, so ASCII \s matches what JS \s matches here.
    val line = WS_RUN.replace(foldAscii(humanLine), " ").trim()
    if (line.isEmpty()) return code
    val room = budget - code.length - 1
    if (room <= 0) return code
    val shown = if (line.length > room) line.take(maxOf(0, room - 3)).trimEnd() + "..." else line
    return "$code $shown"
}
