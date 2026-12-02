plugins {
    id("com.android.application") version "9.5.1" apply false
    // AGP's built-in Kotlin compiles with the Kotlin Gradle plugin on the build classpath: 2.4.x reads NeonJS's classes
    id("org.jetbrains.kotlin.android") version "2.4.21" apply false
}
