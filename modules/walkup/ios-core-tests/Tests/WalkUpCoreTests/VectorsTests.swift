import Foundation
import XCTest
@testable import WalkUpCore

/// Asserts the Swift ports reproduce the JS output in /test-vectors exactly (same checks as the Kotlin VectorsTest).
final class VectorsTests: XCTestCase {
  private var dir: URL {
    URL(fileURLWithPath: #filePath).deletingLastPathComponent() // Tests/WalkUpCoreTests
      .appendingPathComponent("../../../../../test-vectors").standardizedFileURL
  }

  private func load(_ name: String) throws -> [String: Any] {
    let data = try Data(contentsOf: dir.appendingPathComponent(name))
    return try JSONSerialization.jsonObject(with: data) as! [String: Any]
  }

  func testRngMatchesJs() throws {
    let v = try load("rng.json")
    var rng = Mulberry32(seed: UInt32(num(v["seed"])))
    for expected in v["values"] as! [Double] { XCTAssertEqual(rng.next(), expected) }
  }

  func testScheduleMatchesJs() throws {
    let v = try load("schedule.json")
    let tz = TimeZone(identifier: v["timeZone"] as! String)!
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let now = iso.date(from: v["now"] as! String)!
    for c in v["cases"] as! [[String: Any]] {
      let a = c["alarm"] as! [String: Any]
      let repeatRule = a["repeat"] as! [String: Any]
      let days = (repeatRule["kind"] as? String) == "weekly" ? (repeatRule["days"] as! [Any]).map { Int(num($0)) } : []
      let expected = (c["next"] as! [String]).map { iso.date(from: $0)! }
      let actual = Schedule.upcoming(hour: Int(num(a["hour"])), minute: Int(num(a["minute"])), days: days, after: now, count: 12, timeZone: tz)
      XCTAssertEqual(actual, expected, c["name"] as! String)
    }
  }

  func testEscalationMatchesJs() throws {
    let v = try load("escalation.json")
    for (name, raw) in v {
      let c = raw as! [String: Any]
      let plan = try EscalationPlan.from(c["plan"] as! [String: Any])
      for pair in c["gain"] as! [[Double]] {
        XCTAssertEqual(Timeline.gainAt(plan, pair[0]), pair[1], accuracy: 1e-6, "\(name) gain@\(pair[0])")
      }
      let expected = c["events"] as! [[String: Any]]
      let actual = EventScheduler.schedule(plan, untilMs: 6 * 60_000)
      XCTAssertEqual(actual.count, expected.count, "\(name) event count")
      for (i, (e, a)) in zip(expected, actual).enumerated() {
        let msg = "\(name) event \(i)"
        XCTAssertEqual(a.atMs, Int64(num(e["atMs"])), msg)
        XCTAssertEqual(a.sample, e["sample"] as? String, msg)
        XCTAssertEqual(a.role, e["role"] as? String, msg)
        XCTAssertEqual(a.pan, num(e["pan"]), accuracy: 1e-9, msg)
        XCTAssertEqual(a.pitch, num(e["pitch"]), accuracy: 1e-9, msg)
        XCTAssertEqual(a.gain, num(e["gain"]), accuracy: 1e-9, msg)
      }
    }
  }
}

final class StepFilterTests: XCTestCase {
  func testCountsFromBaselineAndHandlesReset() {
    let f = StepFilter()
    f.start(baseline: 5_000)
    f.onSteps(tMs: 1_000, cumulative: 5_010)
    f.onSteps(tMs: 60_000, cumulative: 4)
    f.onSteps(tMs: 61_000, cumulative: 9)
    XCTAssertEqual(f.snapshot.accepted, 19)
  }

  private func walk(_ f: StepFilter, cadence: Double, durationMs: Double, shake: Bool?) {
    var cumulative = 0, exact = 0.0, t = 0.0
    while t <= durationMs {
      if let shake {
        let (hz, amp) = shake ? (7.0, 9.0) : (1.9, 3.0)
        f.onAccel(tMs: t, x: 0, y: 0, z: 9.81 + amp * sin(2 * .pi * hz * t / 1000))
      }
      if t > 0 && Int(t) % 200 == 0 {
        exact += cadence * 0.2
        let next = Int(exact.rounded(.down))
        if next > cumulative { cumulative = next; f.onSteps(tMs: t, cumulative: cumulative) }
      }
      t += 20
    }
  }

  func testAcceptsWalkingRejectsShakingNeverRejectsWithoutAccel() {
    let walkF = StepFilter(); walkF.start(baseline: 0); walk(walkF, cadence: 2, durationMs: 30_000, shake: false)
    XCTAssertEqual(walkF.snapshot.rejected, 0)
    let shakeF = StepFilter(); shakeF.start(baseline: 0); walk(shakeF, cadence: 7, durationMs: 15_000, shake: true)
    XCTAssertGreaterThan(shakeF.snapshot.rejected, shakeF.snapshot.accepted * 2)
    let noAccel = StepFilter(); noAccel.start(baseline: 0); walk(noAccel, cadence: 8, durationMs: 15_000, shake: nil)
    XCTAssertEqual(noAccel.snapshot.rejected, 0)
  }
}

final class RingReducerTests: XCTestCase {
  func testGoalAutoStopEmergencyAndPreview() throws {
    let v = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().appendingPathComponent("../../../../../test-vectors/escalation.json").standardizedFileURL)) as! [String: Any]
    let plan = try EscalationPlan.from((v["normal_seed42"] as! [String: Any])["plan"] as! [String: Any])
    let safety = SafetyConfig()
    let start = RingState.start(alarmId: "a", firedAt: 1_000_000, stepGoal: 50, dismissMethod: "steps", plan: plan, preview: false)

    XCTAssertEqual(RingReducer.reduce(start, .steps(accepted: 50, rejected: 0), plan: plan, safety: safety).outcome, "goal")
    XCTAssertEqual(RingReducer.reduce(start, .tick(elapsedMs: 15 * 60_000), plan: plan, safety: safety).outcome, "auto_stop")

    var noAuto = safety; noAuto.autoStopEnabled = false
    var s = RingReducer.reduce(start, .tick(elapsedMs: 11 * 60_000), plan: plan, safety: noAuto)
    XCTAssertTrue(s.emergencyAvailable)
    s = RingReducer.reduce(s, .emergencyHold(heldMs: 10_000), plan: plan, safety: noAuto)
    XCTAssertEqual(s.outcome, "emergency_stop")

    let preview = RingState.start(alarmId: "a", firedAt: 0, stepGoal: 50, dismissMethod: "steps", plan: plan, preview: true)
    XCTAssertEqual(RingReducer.reduce(preview, .tick(elapsedMs: 10_000), plan: plan, safety: safety).status, "stopped")
    XCTAssertEqual(RingState.from(s.toDict(gain: 0)), s)
  }
}
