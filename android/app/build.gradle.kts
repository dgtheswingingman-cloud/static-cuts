plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.gms.google-services")
}

// Each GitHub build gets a higher version, so a new APK installs over the old.
val run = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

android {
    namespace = "com.staticcuts.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.staticcuts.app"
        minSdk = 26
        targetSdk = 35
        versionCode = run
        versionName = "0.1.$run"
    }

    // The same key for every build (so updates install over each other). It's
    // fine for installing the APK directly; the Play Store will need its own
    // key, kept as a GitHub secret.
    signingConfigs {
        create("shared") {
            storeFile = file("static-cuts-sideload.keystore")
            storePassword = "static-cuts"
            keyAlias = "static-cuts"
            keyPassword = "static-cuts"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("shared")
        }
        debug {
            signingConfig = signingConfigs.getByName("shared")
        }
    }

    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    // Instant notifications through Firebase Cloud Messaging.
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging")
}
