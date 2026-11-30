package app.iris.core.validator

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

sealed interface ParseJsonResult {
    data class Ok(val value: JsonElement) : ParseJsonResult
    data class Err(val error: String) : ParseJsonResult
}

/** Hard cap on the text we scan; model outputs are small (<= a few KB). */
private const val MAX_PARSE_CHARS = 200_000

/** Strict JSON number grammar (RFC 8259). */
private val JSON_NUMBER = Regex("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")

private val STRICT_JSON = Json { isLenient = false }

/**
 * kotlinx-serialization keeps unquoted tokens as raw literals even in strict mode, so reject any
 * non-string primitive that is not true/false/null or a valid JSON number (JS `JSON.parse` semantics).
 */
private fun isStrictJson(e: JsonElement): Boolean {
    return when (e) {
        is JsonNull -> true
        is JsonPrimitive -> e.isString || e.content == "true" || e.content == "false" || JSON_NUMBER.matches(e.content)
        is JsonArray -> e.all { isStrictJson(it) }
        is JsonObject -> e.values.all { isStrictJson(it) }
    }
}

private fun tryParse(s: String): JsonElement? = try {
    val e = STRICT_JSON.parseToJsonElement(s)
    if (isStrictJson(e)) e else null
} catch (e: Exception) {
    null
} catch (e: StackOverflowError) {
    null
}

private fun isContainer(e: JsonElement): Boolean = e is JsonObject || e is JsonArray

/**
 * From [start] (a `{` or `[`), return the index just past the matching close bracket, honouring JSON
 * string literals and escapes. Returns -1 when unbalanced or mismatched.
 */
private fun balancedEnd(text: String, start: Int): Int {
    val stack = ArrayDeque<Char>()
    var inString = false
    var escaped = false
    for (i in start until text.length) {
        val ch = text[i]
        if (inString) {
            if (escaped) escaped = false
            else if (ch == '\\') escaped = true
            else if (ch == '"') inString = false
            continue
        }
        when (ch) {
            '"' -> inString = true
            '{' -> stack.addLast('}')
            '[' -> stack.addLast(']')
            '}', ']' -> {
                if (stack.removeLastOrNull() != ch) return -1
                if (stack.isEmpty()) return i + 1
            }
        }
    }
    return -1
}

/** First balanced top-level JSON object/array in [text] that parses. */
private fun extractFirstJson(text: String): JsonElement? {
    for (i in text.indices) {
        val ch = text[i]
        if (ch != '{' && ch != '[') continue
        val end = balancedEnd(text, i)
        if (end == -1) continue
        val parsed = tryParse(text.substring(i, end))
        if (parsed != null && isContainer(parsed)) return parsed
    }
    return null
}

private val FENCE_RE = Regex("```[ \\t]*([A-Za-z0-9_-]*)[ \\t]*\\r?\\n?([\\s\\S]*?)```")

/**
 * Parse model output text as JSON. Port of parseModelJson in packages/core/src/validator.ts.
 * Tolerates surrounding prose and ```json fences by extracting the first balanced top-level JSON
 * object/array. Never evaluates code. Never throws.
 *
 * Order: (1) whole text (BOM and whitespace trimmed) as JSON; (2) contents of each ``` fenced block;
 * (3) first balanced `{...}` / `[...]` anywhere in the text that parses. Bare scalars are accepted only
 * in step (1).
 */
fun parseModelJson(text: String?): ParseJsonResult {
    try {
        if (text == null) return ParseJsonResult.Err("model output is not a string")
        var s = jsTrim(text.removePrefix("\uFEFF"))
        if (s.isEmpty()) return ParseJsonResult.Err("empty model output")
        if (s.length > MAX_PARSE_CHARS) s = s.substring(0, MAX_PARSE_CHARS)

        tryParse(s)?.let { return ParseJsonResult.Ok(it) }

        for (m in FENCE_RE.findAll(s)) {
            val body = jsTrim(m.groupValues[2])
            if (body.isEmpty()) continue
            val direct = tryParse(body)
            if (direct != null && isContainer(direct)) return ParseJsonResult.Ok(direct)
            extractFirstJson(body)?.let { return ParseJsonResult.Ok(it) }
        }

        extractFirstJson(s)?.let { return ParseJsonResult.Ok(it) }
        return ParseJsonResult.Err("no JSON object found in model output")
    } catch (e: Exception) {
        return ParseJsonResult.Err("could not parse model output: $e")
    } catch (e: StackOverflowError) {
        return ParseJsonResult.Err("could not parse model output: nesting too deep")
    }
}
