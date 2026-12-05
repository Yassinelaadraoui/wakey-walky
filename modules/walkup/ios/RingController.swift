import AVFoundation
import CoreHaptics
import CoreMotion
import Foundation
import UIKit

/**
 * Live in-app ring session on iOS: runs the shared state machine, the audio
 * engine, CMPedometer + accelerometer anti-cheat, haptics and the torch, and
 * pushes snapshots to JS. A background audio session keeps it running when the
 * app is backgrounded. If the app is killed, the watchdog (AlarmKit one-shot on
 * iOS 26+, a notification chain earlier) rings again and the persisted session
 * resumes with the same step count when the app is reopened.
 */
@MainActor
public final class RingController {
  public static let shared = RingController()

  public private(set) var state: RingState?
  public private(set) var lastSnapshot: [String: Any]?
  public var onSnapshot: (([String: Any]) -> Void)?

  private var spec: AlarmSpec?
  private var plan: EscalationPlan?
  private var planDict: [String: Any] = [:]
  private var safety = SafetyConfig()
  private let audio = AudioEngine()
  private let pedometer = CMPedometer()
  private let motion = CMMotionManager()
  private var filter = StepFilter()
  private var lastCumulative: Int?
  private var timer: Timer?
  private var tickCount = 0
  private var haptics: CHHapticEngine?
  private var hapticPlayer: CHHapticAdvancedPatternPlayer?
  private var currentHapticStage: String?
  private var torchOn = false
  private var torchTimer: Timer?
  private var watchdogId: UUID?
  private var observers: [NSObjectProtocol] = []

  // MARK: - Starting

  /// The alarm fired (AlarmKit secondary button, notification tap, or keep-alive timer).
  public func startFromAlarm(alarmId: String, firedAt: Double) {
    if let s = state, s.active { return } // already ringing
    if let saved = AlarmStore.shared.session, saved.state.alarmId == alarmId, saved.state.active {
      return resume(saved)
    }
    guard let spec = AlarmStore.shared.alarm(alarmId) else { return }
    begin(spec, firedAt: firedAt, preview: false)
  }

  public func startSpec(_ spec: AlarmSpec, config: [String: Any], preview: Bool) {
    if !config.isEmpty { AlarmStore.shared.config = config }
    if let s = state, s.active { return }
    begin(spec, firedAt: Date().timeIntervalSince1970 * 1000, preview: preview)
  }

  /// Called on launch: resume a session that was running when the app was killed.
  public func resumeIfNeeded() {
    guard state == nil, let saved = AlarmStore.shared.session, saved.state.active else { return }
    resume(saved)
  }

  private func begin(_ spec: AlarmSpec, firedAt: Double, preview: Bool) {
    AlarmStore.shared.diag("ring session started: \(spec.id)\(preview ? " (preview)" : "")")
    guard var p = spec.plan else { return }
    p.seed = UInt32(truncatingIfNeeded: Int64(firedAt))
    var dict = spec.planDict
    dict["seed"] = Double(p.seed)
    self.spec = spec; plan = p; planDict = dict
    safety = AlarmStore.shared.safety
    state = RingState.start(alarmId: spec.id, firedAt: firedAt, stepGoal: spec.stepGoal, dismissMethod: spec.dismissMethod, plan: p, preview: preview)
    filter = StepFilter(AlarmStore.shared.stepFilterConfig)
    filter.start(baseline: 0) // CMPedometer counts from the fire time, so the baseline is 0
    lastCumulative = nil
    let elapsed = Date().timeIntervalSince1970 * 1000 - firedAt
    startEngines(elapsedMs: max(0, elapsed))
    dispatch(.tick(elapsedMs: max(0, elapsed)))
    persist()
  }

  private func resume(_ saved: AlarmStore.PersistedSession) {
    guard let p = try? EscalationPlan.from(saved.planDict) else { return }
    spec = saved.spec; plan = p; planDict = saved.planDict
    safety = AlarmStore.shared.safety
    state = saved.state
    filter = StepFilter(AlarmStore.shared.stepFilterConfig)
    filter.restore(lastCumulative: saved.lastCumulative ?? 0, counts: StepCounts(accepted: saved.state.steps, rejected: saved.state.rejectedSteps))
    lastCumulative = saved.lastCumulative
    let elapsed = Date().timeIntervalSince1970 * 1000 - saved.state.firedAt
    startEngines(elapsedMs: elapsed)
    dispatch(.tick(elapsedMs: elapsed))
  }

  private func startEngines(elapsedMs: Double) {
    guard let plan, let s = state else { return }
    KeepAlive.shared.refresh() // the ring's own audio keeps the app alive now
    configureAudioSession()
    audio.start(plan: plan, elapsedMs: elapsedMs)
    UIApplication.shared.isIdleTimerDisabled = true
    if s.dismissMethod == "steps" { startMotion(from: Date(timeIntervalSince1970: s.firedAt / 1000)) }
    startHaptics()
    observeSystem()
    timer?.invalidate()
    timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.tick() }
    }
  }

  // MARK: - Loop

  private func tick() {
    guard let s = state, s.active else { return }
    let elapsed = Date().timeIntervalSince1970 * 1000 - s.firedAt
    let walking = filter.isWalking(nowMs: Date().timeIntervalSince1970 * 1000)
    audio.update(elapsedMs: elapsed, audible: s.audible, walking: walking)
    tickCount += 1
    if tickCount % 5 == 0 { dispatch(.tick(elapsedMs: elapsed)) }   // state at 4 Hz
    if tickCount % 40 == 0 { persist() }                            // every 2 s
    if tickCount % 600 == 1 { Task { await armWatchdog() } }        // every 30 s
  }

  public func dispatch(_ e: RingEvent) {
    guard let s = state, let plan else { return }
    let next = RingReducer.reduce(s, e, plan: plan, safety: safety)
    if next == s { return }
    state = next
    applyEffects(next)
    if !next.active { finish(next) } else { emit() }
  }

  private func applyEffects(_ s: RingState) {
    guard let plan else { return }
    let stage = Timeline.stageAt(plan, s.elapsedMs)
    if s.audible { playHaptics(stage) } else { stopHaptics() }
    setTorch(s.audible && stage.flash && !safety.photosensitivityMode && !s.preview)
  }

  private func finish(_ s: RingState) {
    AlarmStore.shared.diag("ring session ended: \(s.alarmId) status=\(s.status)")
    timer?.invalidate(); timer = nil
    audio.stop()
    stopHaptics(); setTorch(false)
    pedometer.stopUpdates(); motion.stopAccelerometerUpdates()
    observers.forEach(NotificationCenter.default.removeObserver); observers = []
    UIApplication.shared.isIdleTimerDisabled = false
    if s.status == "victory" { audio.playVictory() }
    let store = AlarmStore.shared
    if s.outcome != nil { store.appendWakeLog(AlarmStore.wakeLog(s)) }
    store.session = nil
    store.setOccurrenceStart(s.alarmId, nil)
    Task {
      await NotificationScheduler.cancelChain(alarmId: s.alarmId)
      if #available(iOS 26.0, *) {
        #if canImport(AlarmKit)
        AlarmKitScheduler.cancelTransients()
        #endif
      } else {
        await NotificationScheduler.sync(store.alarms) // refill the pending budget
      }
    }
    emit()
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
      KeepAlive.shared.restoreVolume()
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      KeepAlive.shared.refresh() // back to the silent loop if more alarms are set
    }
  }

  public func acknowledgeEnd() {
    if let s = state, s.active { return }
    state = nil; lastSnapshot = nil
  }

  private func emit() {
    guard let s = state else { return }
    let gain = plan.map { Timeline.gainAt($0, s.elapsedMs) } ?? 0
    let snap = s.toDict(gain: gain)
    lastSnapshot = snap
    onSnapshot?(snap)
  }

  private func persist() {
    guard let s = state, let spec, s.active else { return }
    AlarmStore.shared.session = .init(spec: spec, state: s, planDict: planDict, lastCumulative: lastCumulative)
  }

  // MARK: - Watchdog (rings again if the app is killed mid-session)

  private func armWatchdog() async {
    guard let spec, let plan, let s = state, s.active, !s.preview else { return }
    if #available(iOS 26.0, *) {
      #if canImport(AlarmKit)
      if let old = watchdogId { AlarmKitScheduler.cancel(old) }
      let stage = Timeline.stageAt(plan, s.elapsedMs + 60_000).id
      watchdogId = await AlarmKitScheduler.scheduleOneShot(spec, at: Date().addingTimeInterval(60), stage: stage)
      #endif
    } else {
      await NotificationScheduler.armWatchdog(spec, plan: plan, firedAt: Date(timeIntervalSince1970: s.firedAt / 1000))
    }
  }

  // MARK: - Steps

  private func startMotion(from start: Date) {
    if CMPedometer.isStepCountingAvailable() {
      pedometer.startUpdates(from: start) { [weak self] data, _ in
        guard let data else { return }
        let cumulative = data.numberOfSteps.intValue
        DispatchQueue.main.async {
          guard let self else { return }
          self.lastCumulative = cumulative
          let c = self.filter.onSteps(tMs: Date().timeIntervalSince1970 * 1000, cumulative: cumulative)
          self.dispatch(.steps(accepted: c.accepted, rejected: c.rejected))
        }
      }
    }
    if motion.isAccelerometerAvailable {
      motion.accelerometerUpdateInterval = 1.0 / 50
      motion.startAccelerometerUpdates(to: .main) { [weak self] data, _ in
        guard let a = data?.acceleration else { return }
        // CoreMotion reports g; the filter thresholds are in m/s^2.
        self?.filter.onAccel(tMs: Date().timeIntervalSince1970 * 1000, x: a.x * 9.81, y: a.y * 9.81, z: a.z * 9.81)
      }
    }
  }

  // MARK: - Audio session, interruptions, routing

  private func configureAudioSession() {
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playback, mode: .default, options: [])
    try? session.setActive(true)
    forceSpeakerIfNeeded()
  }

  /// With headphones or Bluetooth connected, switch to play-and-record so the output can be
  /// overridden to the built-in speaker. The microphone is never used.
  private func forceSpeakerIfNeeded() {
    let session = AVAudioSession.sharedInstance()
    let external: Set<AVAudioSession.Port> = [.headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .airPlay, .carAudio, .usbAudio]
    let onExternal = session.currentRoute.outputs.contains { external.contains($0.portType) }
    if onExternal {
      try? session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
      try? session.overrideOutputAudioPort(.speaker)
    } else if session.category != .playback {
      try? session.setCategory(.playback, mode: .default, options: [])
    }
    try? session.setActive(true)
  }

  private func observeSystem() {
    let nc = NotificationCenter.default
    observers.forEach(nc.removeObserver)
    observers = [
      nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
        let type = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
        MainActor.assumeIsolated {
          if type == .began { self?.dispatch(.interruption(active: true)) }
          else { try? AVAudioSession.sharedInstance().setActive(true); self?.dispatch(.interruption(active: false)) }
        }
      },
      nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.forceSpeakerIfNeeded() }
      },
      nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self, let plan = self.plan, let s = self.state else { return }
          self.configureAudioSession(); self.audio.start(plan: plan, elapsedMs: s.elapsedMs)
        }
      },
    ]
  }

  // MARK: - Haptics

  private func startHaptics() {
    guard CHHapticEngine.capabilitiesForHardware().supportsHaptics else { return }
    haptics = try? CHHapticEngine()
    haptics?.playsHapticsOnly = true
    haptics?.isAutoShutdownEnabled = false
    haptics?.resetHandler = { [weak self] in try? self?.haptics?.start() }
    try? haptics?.start()
  }

  private func playHaptics(_ stage: Stage) {
    guard let engine = haptics, stage.id != currentHapticStage else { return }
    currentHapticStage = stage.id
    let h = stage.haptics
    var events: [CHHapticEvent] = []
    var t: TimeInterval = 0
    for i in 0..<max(1, h.pulses) {
      events.append(CHHapticEvent(eventType: .hapticContinuous, parameters: [
        CHHapticEventParameter(parameterID: .hapticIntensity, value: Float(h.intensity)),
        CHHapticEventParameter(parameterID: .hapticSharpness, value: stage.id == "war" ? 1 : 0.5),
      ], relativeTime: t, duration: h.onMs / 1000))
      t += h.onMs / 1000 + (i < h.pulses - 1 ? 0.12 : h.offMs / 1000)
    }
    guard let pattern = try? CHHapticPattern(events: events, parameters: []),
          let player = try? engine.makeAdvancedPlayer(with: pattern) else { return }
    player.loopEnabled = true
    try? hapticPlayer?.stop(atTime: CHHapticTimeImmediate)
    hapticPlayer = player
    try? player.start(atTime: CHHapticTimeImmediate)
  }

  private func stopHaptics() {
    try? hapticPlayer?.stop(atTime: CHHapticTimeImmediate)
    hapticPlayer = nil; currentHapticStage = nil
  }

  // MARK: - Torch (war mode, ~2.5 Hz, off in photosensitivity mode)

  private func setTorch(_ enabled: Bool) {
    guard let device = AVCaptureDevice.default(for: .video), device.hasTorch else { return }
    if enabled, torchTimer == nil {
      torchTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self else { return }
          self.torchOn.toggle()
          if (try? device.lockForConfiguration()) != nil { device.torchMode = self.torchOn ? .on : .off; device.unlockForConfiguration() }
        }
      }
    } else if !enabled, let t = torchTimer {
      t.invalidate(); torchTimer = nil; torchOn = false
      if (try? device.lockForConfiguration()) != nil { device.torchMode = .off; device.unlockForConfiguration() }
    }
  }
}
