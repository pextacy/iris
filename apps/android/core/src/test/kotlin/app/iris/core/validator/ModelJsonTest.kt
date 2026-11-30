package app.iris.core.validator

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelJsonTest {
    private fun ok(text: String?): String {
        val r = parseModelJson(text)
        assertTrue("expected ok for <$text>: $r", r is ParseJsonResult.Ok)
        return (r as ParseJsonResult.Ok).value.toString()
    }

    private fun err(text: String?) {
        val r = parseModelJson(text)
        assertTrue("expected error for <$text>: $r", r is ParseJsonResult.Err)
    }

    @Test
    fun plainJson() {
        assertEquals("""{"state":"S"}""", ok("""  {"state":"S"}  """))
        assertEquals("""{"state":"S"}""", ok("﻿{\"state\":\"S\"}"))
        assertEquals("[1,2]", ok("[1,2]"))
        assertEquals("\"S\"", ok("\"S\""))
    }

    @Test
    fun fencedAndProse() {
        assertEquals("""{"a":1}""", ok("```json\n{\"a\":1}\n```"))
        assertEquals("""{"a":1}""", ok("```\n{\"a\":1}\n```"))
        assertEquals("""{"a":"}"}""", ok("Here: {\"a\":\"}\"} done"))
        assertEquals("""{"b":2}""", ok("broken {\"a\": } then {\"b\":2}"))
        assertEquals("""{"x":[1,{"y":"]"}]}""", ok("prefix {\"x\":[1,{\"y\":\"]\"}]} suffix"))
    }

    @Test
    fun rejectsNonJson() {
        err(null)
        err("")
        err("   ")
        err("no json here")
        err("{state: S}")
        err("{\"a\": undefined}")
        err("{\"a\": NaN}")
        err("{\"a\": 01}")
        err("{'a': 1}")
    }

    @Test
    fun scalarsOnlyAcceptedAsWholeText() {
        // a bare number inside prose must not be picked up as the result
        err("The answer is 42")
    }

    @Test
    fun deepNestingDoesNotThrow() {
        val deep = "[".repeat(5000) + "]".repeat(5000)
        parseModelJson(deep)
        parseModelJson("{".repeat(10000))
    }

    @Test
    fun parsedValueIsUsableByValidator() {
        val v = (parseModelJson("{\"state\":\"H\",\"needs\":[\"W\"]}") as ParseJsonResult.Ok).value as JsonObject
        assertEquals(JsonPrimitive("H"), v["state"])
        assertEquals(Json.parseToJsonElement("[\"W\"]"), v["needs"])
    }
}
