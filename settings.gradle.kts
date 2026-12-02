pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
        // upstream NeonJS releases, used only with -Pneonjs=maven
        maven("https://mooner1022.github.io/neon-js/maven") { content { includeGroup("dev.mooner.neonjs") } }
    }
}
rootProject.name = "widgetbench"
include(":app")

// NeonJS is built from source: third_party/neon-js is a git submodule of github.com/Miogram/neon-js pinned at the
// commit the published results were measured with. Its build needs a JDK 25 (run Gradle on one, or have one where Gradle
// finds toolchains). -Pneonjs=maven uses an upstream release instead (see README).
if (providers.gradleProperty("neonjs").orNull != "maven") {
    includeBuild("third_party/neon-js") {
        dependencySubstitution {
            substitute(module("dev.mooner.neonjs:neonjs-core")).using(project(":neonjs-core"))
        }
    }
}
