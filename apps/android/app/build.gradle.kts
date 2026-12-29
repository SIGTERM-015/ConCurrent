import java.io.File
import javax.inject.Inject

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

/** The nightly is another app, with its own name, icon and server, so that a phone can have both. */
val nightly = providers.gradleProperty("concurrentChannel").orElse("stable").get() == "nightly"

val concurrentHost = providers.gradleProperty("concurrentHost")
    .orElse(if (nightly) "nightly.concurrent.sigterm.vodka" else "concurrent.sigterm.vodka")
    .get()
    .trim()
    .removePrefix("https://")
    .removePrefix("http://")
    .trimEnd('/')

require(concurrentHost.isNotEmpty() && !concurrentHost.contains('/')) {
    "concurrentHost must be a bare host name, got '$concurrentHost'"
}

val appVersionName = providers.gradleProperty("concurrentVersionName")
    .orElse("0.0.0-dev")
    .get()
val appVersionCode = providers.gradleProperty("concurrentVersionCode")
    .map { it.toInt() }
    .orElse(1)
    .get()

/** How many changes the app has had, given by the release workflow. 0 for anybody else's build, which is not told of updates. */
val appRevision = providers.gradleProperty("concurrentRevision").map { it.toInt() }.orElse(0).get()

val keystoreFilePath = providers.gradleProperty("androidKeystoreFile")
    .orElse(providers.environmentVariable("ANDROID_KEYSTORE_FILE"))
    .orNull
val keystorePassword = providers.gradleProperty("androidKeystorePassword")
    .orElse(providers.environmentVariable("ANDROID_KEYSTORE_PASSWORD"))
    .orNull
val keyAliasProp = providers.gradleProperty("androidKeyAlias")
    .orElse(providers.environmentVariable("ANDROID_KEY_ALIAS"))
    .orNull
val keyPasswordProp = providers.gradleProperty("androidKeyPassword")
    .orElse(providers.environmentVariable("ANDROID_KEY_PASSWORD"))
    .orNull

val hasReleaseSigning = !keystoreFilePath.isNullOrBlank() &&
    !keystorePassword.isNullOrBlank() &&
    !keyAliasProp.isNullOrBlank() &&
    !keyPasswordProp.isNullOrBlank()

// Robolectric would download Android itself in the middle of a test. As a dependency it is cached, and CI can retry it.
val robolectricAndroid: Configuration by configurations.creating { isTransitive = false }
val robolectricJars = tasks.register<Sync>("robolectricJars") {
    from(robolectricAndroid)
    into(layout.buildDirectory.dir("robolectric"))
}

/** The web app goes in the app for the offline panel, without what is only for a browser or for a nightly. */
abstract class WebAssets : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val dist: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val assets: DirectoryProperty

    @get:Inject
    abstract val files: FileSystemOperations

    @TaskAction
    fun write() {
        if (dist.none { it.name == "index.html" }) throw GradleException("The web app is not built. Run `pnpm build` first.")
        files.sync {
            from(dist)
            into(assets.dir("web"))
        }
    }
}
val webAssets = tasks.register<WebAssets>("webAssets") {
    dist.from(fileTree("../../web/dist") { exclude("sw.js", "og.jpg", "**/manifest.webmanifest", if (nightly) "nightly/**/*.png" else "nightly/**") })
}
androidComponents.onVariants { it.sources.assets?.addGeneratedSourceDirectory(webAssets, WebAssets::assets) }

android {
    namespace = "app.concurrent.android"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.concurrent.android"
        if (nightly) applicationIdSuffix = ".nightly"
        minSdk = 26
        targetSdk = 36
        versionCode = appVersionCode
        versionName = appVersionName

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        buildConfigField("String", "CONCURRENT_HOST", "\"$concurrentHost\"")
        buildConfigField("boolean", "NIGHTLY", nightly.toString())
        buildConfigField("int", "APP_REVISION", appRevision.toString())
        buildConfigField("boolean", "ALLOW_DEBUG_OVERRIDES", "false")
        manifestPlaceholders["concurrentHost"] = concurrentHost
    }

    // Over the resources of `main`, which a build type may replace and `main` itself may not.
    if (nightly) for (type in listOf("debug", "release")) sourceSets[type].res.srcDir("src/nightly/res")
    // `debug` has a manifest of its own, with what the tests open, so there the nightly has one icon.
    if (nightly) sourceSets["release"].manifest.srcFile("src/nightly/AndroidManifest.xml")

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = File(keystoreFilePath!!)
                storePassword = keystorePassword
                keyAlias = keyAliasProp
                keyPassword = keyPasswordProp
            }
        }
    }

    buildTypes {
        debug {
            buildConfigField("boolean", "ALLOW_DEBUG_OVERRIDES", "true")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
        compose = true
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                it.dependsOn(robolectricJars)
                // What it reads together with the tests of the web app.
                it.inputs.dir("../../../packages/core/test/cases").withPathSensitivity(PathSensitivity.RELATIVE)
                it.systemProperty("robolectric.offline", "true")
                it.systemProperty("robolectric.dependency.dir", robolectricJars.get().destinationDir.path)
            }
        }
    }

    lint {
        abortOnError = true
        checkReleaseBuilds = false
        disable += setOf("GradleDependency", "NewerVersionAvailable")
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.browser)
    implementation(libs.android.browser.helper)
    implementation(libs.androidx.core.splashscreen)
    implementation(libs.androidx.glance.appwidget)
    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.androidx.webkit)
    implementation(libs.usb.serial)
    implementation(libs.okhttp)
    implementation(libs.kotlinx.coroutines.android)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    robolectricAndroid(libs.robolectric.android)
    testImplementation(libs.androidx.test.core.ktx)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.androidx.glance.testing)
    testImplementation(libs.androidx.glance.appwidget.testing)

    androidTestImplementation(libs.androidx.test.core.ktx)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.uiautomator)
    androidTestImplementation(libs.okhttp.mockwebserver)
}
