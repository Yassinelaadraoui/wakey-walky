// swift-tools-version:5.9
// Runs the pure-Swift core (modules/walkup/ios/Core) against /test-vectors.
// On a Mac (or Linux with Swift installed): cd modules/walkup/ios-core-tests && swift test
import PackageDescription

let package = Package(
  name: "WalkUpCoreTests",
  platforms: [.macOS(.v13)],
  products: [.library(name: "WalkUpCore", targets: ["WalkUpCore"])],
  targets: [
    .target(name: "WalkUpCore", path: "../ios/Core"),
    .testTarget(name: "WalkUpCoreTests", dependencies: ["WalkUpCore"], path: "Tests/WalkUpCoreTests"),
  ]
)
