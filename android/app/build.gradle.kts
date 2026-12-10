// RTOIQ Android app: a Trusted Web Activity that opens the RTOIQ web app in Chrome.
// Build: gradle -p android assembleRelease -PtwaHost=www.rtoiq.com
// Signing: a throwaway key generated in CI (see .github/workflows/android-apk.yml). Not a Play Store key.
plugins { id("com.android.application") }

val twaHost: String = (project.findProperty("twaHost") as String?) ?: "www.rtoiq.com"
val twaPath: String = (project.findProperty("twaPath") as String?) ?: "/app"
val keystorePath: String? = System.getenv("RTOIQ_APK_KEYSTORE")

android {
    namespace = "com.rtoiq.app"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.rtoiq.app"
        minSdk = 23
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0-beta"
        manifestPlaceholders["twaHost"] = twaHost
        resValue("string", "launchUrl", "https://$twaHost$twaPath")
    }
    signingConfigs {
        if (keystorePath != null) {
            create("ci") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("RTOIQ_APK_KEYSTORE_PASS")
                keyAlias = "rtoiq"
                keyPassword = System.getenv("RTOIQ_APK_KEYSTORE_PASS")
            }
        }
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = if (keystorePath != null) signingConfigs.getByName("ci") else signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.5.0")
}
