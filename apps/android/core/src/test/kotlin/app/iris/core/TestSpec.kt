package app.iris.core

import app.iris.core.retrieval.GuidePack
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

/** Locates the shared spec/ and guides/ folders (system properties set in core/build.gradle.kts, else walk up). */
object TestSpec {
    private fun dir(prop: String, name: String): File {
        System.getProperty(prop)?.let { File(it) }?.takeIf { it.isDirectory }?.let { return it }
        var d: File? = File("").absoluteFile
        while (d != null) {
            val c = File(d, name)
            if (File(c, if (name == "spec") "codec/golden.json" else "tr/pack.json").isFile) return c
            d = d.parentFile
        }
        error("cannot find $name/ directory")
    }

    val specDir: File by lazy { dir("iris.spec.dir", "spec") }
    val guidesDir: File by lazy { dir("iris.guides.dir", "guides") }

    val golden: JsonObject by lazy { Json.parseToJsonElement(File(specDir, "codec/golden.json").readText()).jsonObject }

    fun goldenList(key: String): List<JsonObject> = golden.getValue(key).jsonArray.map { it.jsonObject }

    fun pack(lang: String): GuidePack =
        GuidePack.parseOrNull(File(guidesDir, "$lang/pack.json").readText()) ?: error("pack $lang did not parse")

    fun JsonObject.str(key: String): String = getValue(key).jsonPrimitive.content
    fun JsonObject.strOrNull(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
    fun JsonObject.bool(key: String): Boolean = getValue(key).jsonPrimitive.content == "true"
    fun JsonObject.num(key: String): Double = getValue(key).jsonPrimitive.content.toDouble()

    /** Order-insensitive structural equality for JSON objects (numbers compared by value). */
    fun jsonEquals(a: JsonElement?, b: JsonElement?): Boolean = when {
        a is JsonObject && b is JsonObject -> a.keys == b.keys && a.keys.all { jsonEquals(a[it], b[it]) }
        a is JsonArray && b is JsonArray -> a.size == b.size && a.indices.all { jsonEquals(a[it], b[it]) }
        a is JsonPrimitive && b is JsonPrimitive ->
            if (a.isString || b.isString) a.isString == b.isString && a.content == b.content
            else a.content == b.content || a.content.toDoubleOrNull() == b.content.toDoubleOrNull()
        else -> a == b
    }
}
