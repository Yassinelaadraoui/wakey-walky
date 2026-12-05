plugins { kotlin("jvm") version "2.1.20" }

kotlin { jvmToolchain(21) }

sourceSets {
  main { kotlin.srcDir("../android/src/main/java/com/walkup/core") }
  test { kotlin.srcDir("../android/src/test/java/com/walkup/core") }
}

dependencies {
  // org.json ships with Android; on the plain JVM we need the real library.
  implementation("org.json:json:20240303")
  testImplementation("junit:junit:4.13.2")
}

tasks.test {
  systemProperty("vectorsDir", rootDir.resolve("../../../test-vectors").absolutePath)
  testLogging { events("passed", "failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
