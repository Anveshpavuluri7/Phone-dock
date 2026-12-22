plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.phonedock.panel"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.phonedock.panel"
        minSdk = 21          // Android 5.0 — works on most old phones
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    sourceSets {
        // The panel UI (HTML/JS/CSS) is shared with the desktop designer:
        // ../../shared/panel is packaged as assets/panel inside the APK.
        getByName("main").assets.srcDirs("src/main/assets", "../../shared")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Signed with the debug key so `assembleRelease` gives an installable APK
            // without extra setup. Use your own keystore if you publish it.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}
