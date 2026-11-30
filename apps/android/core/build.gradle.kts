// Pure Kotlin/JVM module: codec, validator, retrieval, guard, board.
// No Android or Firebase dependencies so it runs under plain `./gradlew :core:test`.
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    api(libs.kotlinx.serialization.json)

    testImplementation(libs.junit)
    testImplementation(libs.kotlin.test)
}

tasks.withType<Test>().configureEach {
    // Shared spec (golden vectors, prompts) and guide packs for JVM tests.
    systemProperty("iris.spec.dir", rootDir.resolve("../../spec").canonicalPath)
    systemProperty("iris.guides.dir", rootDir.resolve("../../guides").canonicalPath)
}
