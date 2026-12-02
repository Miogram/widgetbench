plugins {
    id("com.android.application")
}

// the NeonJS revision in third_party/neon-js, or the upstream release used with -Pneonjs=maven
val neonjsMavenVersion = "0.1.9"
val useMaven = providers.gradleProperty("neonjs").orNull == "maven"
val neonjsVersion = if (useMaven) neonjsMavenVersion else
    providers.exec { commandLine("git", "-C", rootProject.file("third_party/neon-js").path, "rev-parse", "--short", "HEAD") }
        .standardOutput.asText.map { it.trim() }.getOrElse("source")

android {
    namespace = "app.miogram.widgetbench"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.miogram.widgetbench"
        minSdk = 31
        targetSdk = 36
        versionCode = 2
        versionName = "1.0"
        buildConfigField("String", "NEONJS_VERSION", "\"$neonjsVersion\"")
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        release {
            // measured as shipped: R8-optimised, not debuggable; signed with the debug key so that anyone can build it
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    packaging { resources.excludes += setOf("META-INF/**") }
}

// generated assets: Telegram's corpus widgets if scripts/fetch-corpus.sh fetched them, the list of widgets the bench
// runs (built-in samples first), and the licence notices shown by the app
val generatedAssets = layout.buildDirectory.dir("generated/widgetbench-assets")
val widgetbenchAssets by tasks.registering {
    val corpusDir = rootProject.file("corpus")
    val corpusList = rootProject.file("scripts/corpus-files.txt")
    val samplesDir = file("src/main/assets/samples")
    val notices = listOf(rootProject.file("THIRD_PARTY_NOTICES.md"), rootProject.file("third_party/neon-js/NOTICE"),
        rootProject.file("third_party/neon-js/LICENSE"), rootProject.file("LICENSE"))
    inputs.dir(samplesDir)
    inputs.files(corpusList, notices)
    inputs.files(fileTree(corpusDir) { include("**/*.html") })
    outputs.dir(generatedAssets)
    doLast {
        val out = generatedAssets.get().asFile
        out.deleteRecursively()
        val corpus = corpusList.readLines().filter { it.isNotBlank() && File(corpusDir, it).isFile }
        corpus.forEach { File(corpusDir, it).copyTo(File(out, "corpus/$it")) }
        val samples = samplesDir.listFiles()!!.filter { it.name.endsWith(".html") }.map { "samples/${it.name}" }.sorted()
        File(out, "lists").mkdirs()
        File(out, "lists/widgets.txt").writeText((samples + corpus.map { "corpus/$it" }).joinToString("\n", postfix = "\n"))
        File(out, "licenses").mkdirs()
        File(out, "licenses/NOTICES.txt").writeText(buildString {
            append("widgetbench\nCopyright (C) 2026 the widgetbench authors\n\n")
            append("This program is free software under the GNU General Public License, version 3 or later.\n")
            append("Source code: https://github.com/Miogram/widgetbench\n\n")
            notices.filter { it.isFile }.forEach { append(it.readText()).append("\n\n") }
        })
        logger.lifecycle("widgetbench: ${samples.size} built-in samples, ${corpus.size} corpus widgets")
    }
}
android.sourceSets["main"].assets.srcDirs(file("build/generated/widgetbench-assets"))
tasks.named("preBuild") { dependsOn(widgetbenchAssets) }

dependencies {
    // substituted by the source build of third_party/neon-js unless -Pneonjs=maven
    implementation("dev.mooner.neonjs:neonjs-core:$neonjsMavenVersion")
}
