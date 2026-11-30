package app.iris.firebase

import app.iris.SpecFiles
import app.iris.core.retrieval.Bm25
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class IrisConfigTest {
    private val spec: JsonObject by lazy {
        Json.parseToJsonElement(File(SpecFiles.specDir, "remote-config.json").readText()) as JsonObject
    }

    @Test
    fun builtInDefaultsMirrorSpecRetrievalKeys() {
        for (k in listOf(
            IrisConfig.RETRIEVAL_THRESHOLD,
            IrisConfig.RETRIEVAL_TOP_K,
            IrisConfig.RETRIEVAL_MIN_MATCHED_TERMS,
            IrisConfig.RETRIEVAL_MIN_COVERAGE,
        )) {
            val specValue = spec[k]!!.jsonPrimitive.content.toDouble()
            assertEquals(k, specValue, (IrisConfig.BUILT_IN[k] as Number).toDouble(), 0.0)
        }
        val c = IrisConfig.fromMap(emptyMap())
        assertEquals(Bm25.DEFAULT_MIN_MATCHED_TERMS, c.retrievalMinMatchedTerms)
        assertEquals(Bm25.DEFAULT_MIN_COVERAGE, c.retrievalMinCoverage, 0.0)
    }

    @Test
    fun readsRelevanceGuardKeysFromFetchedValues() {
        val c = IrisConfig.fromMap(
            mapOf(IrisConfig.RETRIEVAL_MIN_MATCHED_TERMS to 1.0, IrisConfig.RETRIEVAL_MIN_COVERAGE to "0.75"),
        )
        assertEquals(1, c.retrievalMinMatchedTerms)
        assertEquals(0.75, c.retrievalMinCoverage, 0.0)
    }

    @Test
    fun nonFiniteRelevanceGuardValuesFallBackToDefaults() {
        val c = IrisConfig.fromMap(
            mapOf(
                IrisConfig.RETRIEVAL_MIN_MATCHED_TERMS to Double.NaN,
                IrisConfig.RETRIEVAL_MIN_COVERAGE to Double.POSITIVE_INFINITY,
            ),
        )
        assertEquals(2, c.retrievalMinMatchedTerms)
        assertEquals(0.5, c.retrievalMinCoverage, 0.0)
    }

    @Test
    fun retrievalValuesAreRoundedAndClampedLikeTheWeb() {
        val c = IrisConfig.fromMap(
            mapOf(
                IrisConfig.RETRIEVAL_TOP_K to 0.0,
                IrisConfig.RETRIEVAL_THRESHOLD to -3.0,
                IrisConfig.RETRIEVAL_MIN_MATCHED_TERMS to 2.6,
                IrisConfig.RETRIEVAL_MIN_COVERAGE to 7.0,
            ),
        )
        assertEquals(1, c.retrievalTopK)
        assertEquals(0.0, c.retrievalThreshold, 0.0)
        assertEquals(3, c.retrievalMinMatchedTerms)
        assertEquals(1.0, c.retrievalMinCoverage, 0.0)
        assertEquals(3, IrisConfig.fromMap(mapOf(IrisConfig.RETRIEVAL_TOP_K to 2.6)).retrievalTopK)
        assertEquals(5, IrisConfig.fromMap(mapOf(IrisConfig.RETRIEVAL_TOP_K to 50.0)).retrievalTopK)
        assertEquals(1.5, IrisConfig.fromMap(mapOf(IrisConfig.RETRIEVAL_THRESHOLD to Double.NaN)).retrievalThreshold, 0.0)
    }
}
