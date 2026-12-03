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
        // Play Store upload key: only on GitHub (secrets), never in the repo.
        // Until it's set up, Play builds use the shared key (for testing only;
        // the Play Store would need the real one).
        val playStore = System.getenv("PLAY_KEYSTORE_FILE")
        if (playStore != null && file(playStore).exists()) {
            create("play") {
                storeFile = file(playStore)
                storePassword = System.getenv("PLAY_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("PLAY_KEY_ALIAS") ?: "upload"
                keyPassword = System.getenv("PLAY_KEY_PASSWORD") ?: System.getenv("PLAY_KEYSTORE_PASSWORD")
            }
        }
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
            // Signed per version (direct / play) below.
        }
        debug {
            signingConfig = signingConfigs.getByName("shared")
        }
    }

    // Two versions of the app (owner, 3 Dec):
    //   direct: the download from static-cuts.com/mobile; updates itself.
    //   play:   for the Google Play Store; the store updates it, and premium
    //           can't be bought inside it (Play's billing rules), so the site
    //           hides the buy buttons there.
    flavorDimensions += "store"
    productFlavors {
        create("direct") {
            dimension = "store"
            buildConfigField("String", "STORE", "\"direct\"")
            signingConfig = signingConfigs.getByName("shared")
        }
        create("play") {
            dimension = "store"
            buildConfigField("String", "STORE", "\"play\"")
            signingConfig = signingConfigs.findByName("play") ?: signingConfigs.getByName("shared")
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
