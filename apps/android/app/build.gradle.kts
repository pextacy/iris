import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
}

// Firebase native config is supplied by the owner and never committed.
// Without it the app builds and runs in offline mode (deterministic fallbacks, "cloud unavailable").
val hasGoogleServices = file("google-services.json").exists()
if (hasGoogleServices) {
    apply(plugin = "com.google.gms.google-services")
} else {
    logger.lifecycle("Iris: app/google-services.json not found, building in offline mode (no Firebase).")
}

// Copies the shared repo folders into a generated assets dir so they are packaged as
//   assets/guides/<lang>/pack.json
//   assets/spec/remote-config.json, assets/spec/prompts/*.json, assets/spec/codec/*.json
val irisAssetsDir = layout.buildDirectory.dir("generated/irisAssets")
val copyIrisAssets = tasks.register<Sync>("copyIrisAssets") {
    from(rootProject.layout.projectDirectory.dir("../../guides")) { into("guides") }
    from(rootProject.layout.projectDirectory.dir("../../spec")) { into("spec") }
    into(irisAssetsDir)
}

android {
    namespace = "app.iris"
    compileSdk = libs.versions.compileSdk.get().toInt()

    defaultConfig {
        applicationId = "app.iris"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = libs.versions.targetSdk.get().toInt()
        versionCode = 1
        versionName = "0.1.0"
        buildConfigField("boolean", "FIREBASE_CONFIGURED", hasGoogleServices.toString())
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    sourceSets {
        getByName("main").assets.srcDir(copyIrisAssets)
    }

    testOptions {
        // Plain JVM unit tests: android.util.Log and other framework stubs return defaults instead of throwing.
        unitTests.isReturnDefaultValues = true
    }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

// Every task that reads the assets source set (asset merge, lint models) needs the copied guides/spec first.
tasks.matching { t ->
    t.name != copyIrisAssets.name && (t.name.endsWith("Assets") || t.name.contains("Lint", ignoreCase = true))
}.configureEach {
    dependsOn(copyIrisAssets)
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
        optIn.addAll(
            "com.google.firebase.ai.type.PublicPreviewAPI",
            "androidx.compose.material3.ExperimentalMaterial3Api",
        )
    }
}

dependencies {
    implementation(project(":core"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons.extended)
    debugImplementation(libs.compose.ui.tooling)

    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)
    implementation(libs.kotlinx.serialization.json)

    // Firebase (BoM 35.2.0). Hybrid inference: firebase-ai + firebase-ai-ondevice (not in the BoM, pinned).
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.ai)
    implementation(libs.firebase.ai.ondevice)
    ksp(libs.firebase.ai.ksp.processor)
    implementation(libs.firebase.auth)
    implementation(libs.firebase.firestore)
    implementation(libs.firebase.config)
    // App Check: Play Integrity for release, debug provider for debug builds only.
    releaseImplementation(libs.firebase.appcheck.playintegrity)
    debugImplementation(libs.firebase.appcheck.debug)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.mockk)
}
