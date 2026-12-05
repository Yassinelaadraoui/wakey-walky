// Standalone JVM build that compiles the pure-Kotlin core (com.walkup.core) and
// runs its unit tests without the Android SDK. Run: gradle test
rootProject.name = "walkup-core-tests"
pluginManagement { repositories { maven("https://maven-central.storage-download.googleapis.com/maven2/"); gradlePluginPortal(); mavenCentral() } }
dependencyResolutionManagement { repositories { maven("https://maven-central.storage-download.googleapis.com/maven2/"); mavenCentral() } }
