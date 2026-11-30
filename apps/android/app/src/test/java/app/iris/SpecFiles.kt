package app.iris

import java.io.File

/** Finds the repo's shared spec/ folder from the Gradle test working directory (apps/android/app). */
object SpecFiles {
    val specDir: File by lazy {
        var d: File? = File("").absoluteFile
        while (d != null) {
            val c = File(d, "spec")
            if (File(c, "prompts/guide_answer.json").isFile) return@lazy c
            d = d.parentFile
        }
        error("spec/ not found")
    }

    fun prompt(id: String): String = File(specDir, "prompts/$id.json").readText()
}
