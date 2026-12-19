import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.ksp)
}

val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "dev.nerdx.kapsula"
    compileSdk = 37
    compileSdkMinor = 2
    ndkVersion = "29.0.14206865" // mantener igual a ndkVer (abajo)

    defaultConfig {
        applicationId = "dev.nerdx.kapsula"
        minSdk = 26
        targetSdk = 36
        versionCode = 6
        versionName = "1.5"
        ndk {
            // Las ABIs para las que se compila el motor nativo adblock-rust.
            abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64")
        }
    }

    sourceSets {
        getByName("main") {
            jniLibs.directories.add(layout.buildDirectory.dir("rustJniLibs").get().asFile.path)
        }
    }

    signingConfigs {
        if (keystoreProps.getProperty("storeFile") != null) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
    }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

ksp {
    arg("room.schemaLocation", "$projectDir/schemas")
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.process)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.extended)
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    ksp(libs.androidx.room.compiler)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.work.runtime.ktx)
    debugImplementation(libs.androidx.compose.ui.tooling)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation("org.json:json:20250517")
}

// ------------------------------------------------------------------ motor nativo (Rust)
val localProps = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
val sdkDir: String = localProps.getProperty("sdk.dir") ?: System.getenv("ANDROID_HOME") ?: System.getenv("ANDROID_SDK_ROOT") ?: ""
val ndkVer = "29.0.14206865"

val buildRustAdblock = tasks.register<Exec>("buildRustAdblock") {
    description = "Compila adblock-rust (JNI) para Android con cargo-ndk"
    val crate = rootProject.file("native/kapsula-adblock")
    val out = layout.buildDirectory.dir("rustJniLibs")
    inputs.dir(crate.resolve("src"))
    inputs.file(crate.resolve("Cargo.toml"))
    inputs.file(crate.resolve("Cargo.lock"))
    outputs.dir(out)
    workingDir = crate
    val homeCargo = File(System.getProperty("user.home"), ".cargo/bin/cargo")
    val cargo = if (homeCargo.exists()) homeCargo.absolutePath else "cargo"
    environment("ANDROID_NDK_HOME", System.getenv("ANDROID_NDK_HOME") ?: "$sdkDir/ndk/$ndkVer")
    commandLine(
        cargo, "ndk",
        "-t", "arm64-v8a", "-t", "armeabi-v7a", "-t", "x86_64",
        "-P", "26",
        "-o", out.get().asFile.absolutePath,
        "build", "--release", "--locked",
    )
}

tasks.named("preBuild") { dependsOn(buildRustAdblock) }

// Las pruebas JVM cargan la versión host del motor si existe (cargo build --release).
tasks.withType<Test>().configureEach {
    val hostLib = rootProject.file("native/kapsula-adblock/target/release")
    systemProperty("java.library.path", hostLib.absolutePath)
    systemProperty("kapsula.hostLib", hostLib.absolutePath)
}
