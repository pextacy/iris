package app.iris.feature.board

import java.io.ByteArrayOutputStream

/** A parsed iris:// link. Everything in it is untrusted DATA: it is only prefilled and goes to the codec. */
sealed interface IrisLink {
    /**
     * `iris://board?code=<code>`, `iris://board?text=<text>` (also `s`/`body`), `iris://status/<code>` or
     * `iris://<code>`. [fromQr] is true for the `?code=` form, which is what "Show as QR" encodes.
     */
    data class StatusText(val text: String, val fromQr: Boolean) : IrisLink

    /** `iris://family?family=<id>` (or `iris://family/<id>`): prefills the invite-code field. */
    data class Family(val familyId: String) : IrisLink
}

/**
 * iris:// deep links, in parity with iOS BoardInbox / BoardStore.handle(url:). Pure Kotlin (no android.net.Uri)
 * so it is unit-testable. Links never act on their own: the user confirms (Read codes / Join).
 */
object BoardLinks {
    const val SCHEME = "iris"

    /** Longest text taken from a link; anything longer is cut (a status code is at most 60 chars). */
    const val MAX_TEXT = 2000

    private val TEXT_PARAMS = listOf("text", "code", "s", "body")

    /** `iris://board?code=<percent-encoded code>`: what the "Show as QR" image encodes. */
    fun boardCodeLink(code: String): String = "$SCHEME://board?code=${percentEncode(code.trim())}"

    /** `iris://family?family=<id>`. */
    fun familyLink(familyId: String): String = "$SCHEME://family?family=${percentEncode(familyId)}"

    fun parse(link: String?): IrisLink? {
        val raw = link?.trim().orEmpty()
        val colon = raw.indexOf(':')
        if (colon <= 0 || !raw.substring(0, colon).equals(SCHEME, ignoreCase = true)) return null
        val rest = raw.substring(colon + 1).substringBefore('#')
        val afterSlashes = rest.trimStart('/')
        val authorityAndPath = afterSlashes.substringBefore('?')
        val host = authorityAndPath.substringBefore('/').lowercase()
        val path = authorityAndPath.substringAfter('/', "")
        val query = parseQuery(if ('?' in afterSlashes) afterSlashes.substringAfter('?') else "")

        if (host == "family") {
            val candidate = query["family"] ?: query["id"] ?: percentDecode(path)
            val normalized = candidate.filter { it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' }
            val id = BoardRepository.extractFamilyId(normalized) ?: return null
            return IrisLink.Family(id)
        }

        for (name in TEXT_PARAMS) {
            val v = query[name]?.trim()
            if (!v.isNullOrEmpty()) return IrisLink.StatusText(clip(v), fromQr = name == "code")
        }
        // iris://status/<code> or iris://<code>: everything after the scheme up to any query (minus "status/").
        var body = percentDecode(authorityAndPath).trim()
        if (body.startsWith("status/", ignoreCase = true)) body = body.substring("status/".length).trim()
        if (body.isEmpty() || body.equals("board", ignoreCase = true) || body.equals("status", ignoreCase = true)) return null
        return IrisLink.StatusText(clip(body), fromQr = false)
    }

    private fun clip(s: String): String = if (s.length > MAX_TEXT) s.substring(0, MAX_TEXT) else s

    /** First value per key. `+` stays a plus (same as iOS URLComponents). */
    private fun parseQuery(q: String): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        for (pair in q.split('&')) {
            if (pair.isEmpty()) continue
            val k = percentDecode(pair.substringBefore('='))
            val v = percentDecode(pair.substringAfter('=', ""))
            if (k !in out) out[k] = v
        }
        return out
    }

    /** RFC 3986 percent-decoding as UTF-8. Malformed escapes are kept as written. */
    internal fun percentDecode(s: String): String {
        if ('%' !in s) return s
        val bytes = ByteArrayOutputStream()
        val sb = StringBuilder()
        fun flush() {
            if (bytes.size() > 0) {
                sb.append(bytes.toByteArray().toString(Charsets.UTF_8))
                bytes.reset()
            }
        }
        var i = 0
        while (i < s.length) {
            val c = s[i]
            val hi = if (c == '%' && i + 2 < s.length) Character.digit(s[i + 1], 16) else -1
            val lo = if (hi >= 0) Character.digit(s[i + 2], 16) else -1
            if (hi >= 0 && lo >= 0) {
                bytes.write(hi * 16 + lo)
                i += 3
            } else {
                flush()
                sb.append(c)
                i++
            }
        }
        flush()
        return sb.toString()
    }

    /** Percent-encodes everything except RFC 3986 unreserved characters (so `|` becomes `%7C`). */
    internal fun percentEncode(s: String): String {
        val sb = StringBuilder()
        for (b in s.toByteArray(Charsets.UTF_8)) {
            val c = (b.toInt() and 0xFF).toChar()
            if (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c == '-' || c == '.' || c == '_' || c == '~') {
                sb.append(c)
            } else {
                sb.append('%').append(HEX[(b.toInt() ushr 4) and 0xF]).append(HEX[b.toInt() and 0xF])
            }
        }
        return sb.toString()
    }

    private const val HEX = "0123456789ABCDEF"

    // ---- Hand-off from MainActivity to the board ------------------------------------------------------

    private data class Pending(val sharedText: String, val link: IrisLink)

    @Volatile private var pending: Pending? = null

    /**
     * Text MainActivity passes to AppContainer.offerSharedText for [link] (which also opens the board tab).
     * A family link is handed over as an "IRIS-FAMILY:<id>" invite text.
     */
    fun sharedTextFor(link: IrisLink): String = when (link) {
        is IrisLink.StatusText -> link.text
        is IrisLink.Family -> BoardRepository.INVITE_PREFIX + link.familyId
    }

    /** Remembers that the next shared text came from [link], so the board prefills instead of reading at once. */
    fun offer(link: IrisLink): String = sharedTextFor(link).also { pending = Pending(it, link) }

    /** The link behind [sharedText], if it came from one (consumed). Plain ACTION_SEND text returns null. */
    fun take(sharedText: String): IrisLink? {
        val p = pending ?: return null
        pending = null
        return p.link.takeIf { p.sharedText == sharedText }
    }
}
