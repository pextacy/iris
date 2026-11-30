// Top-level build file. Module configuration lives in app/ and core/.
plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.ksp) apply false
    // Applied by :app only when app/google-services.json exists (offline mode otherwise).
    alias(libs.plugins.google.services) apply false
}
