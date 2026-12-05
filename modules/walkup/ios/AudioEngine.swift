import AVFoundation
import Foundation

/**
 * AVAudioEngine soundscape player. Mirrors the Android mixer:
 *  - beds: looping AVAudioPlayerNodes for the current stage, crossfaded on stage change
 *  - one-shots: a pool of player nodes, each through AVAudioUnitTimePitch for pitch,
 *    with per-event pan and gain, scheduled from EventScheduler (same seed as JS/Kotlin)
 *  - booms duck the beds briefly
 *  - master gain = Timeline.gainAt (includes the user's safety cap), smoothed per tick
 *
 * iOS can't raise the system volume, so the effective level is gainAt x media volume.
 * (AlarmKit alarms and Critical Alerts use their own alarm volume; see the README.)
 */
final class AudioEngine {
  private let engine = AVAudioEngine()
  private let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 2)!
  private var buffers: [String: AVAudioPCMBuffer] = [:]
  private var missing = Set<String>()
  private var beds: [String: (node: AVAudioPlayerNode, gain: Float, target: Float, level: Float)] = [:]
  // player -> time-pitch -> per-voice mixer (pan/volume) -> main mixer. Mixing settings on the
  // player itself would be ignored because an effect sits between it and the mixer.
  private var pool: [(player: AVAudioPlayerNode, pitch: AVAudioUnitTimePitch, mixer: AVAudioMixerNode)] = []
  private var poolIndex = 0
  private var plan: EscalationPlan?
  private var events: [ScheduledEvent] = []
  private var nextEvent = 0
  private var scheduledUntil = 0.0
  private var currentStage: String?
  private var smoothed: Float = 0
  private var duck: Float = 1
  private let bundle: Bundle

  init() {
    // Sounds ship in the pod's WalkUpSounds resource bundle.
    let podBundle = Bundle(for: AudioEngine.self)
    bundle = podBundle.url(forResource: "WalkUpSounds", withExtension: "bundle").flatMap(Bundle.init(url:)) ?? podBundle
    for _ in 0..<12 {
      let p = AVAudioPlayerNode(), tp = AVAudioUnitTimePitch(), m = AVAudioMixerNode()
      engine.attach(p); engine.attach(tp); engine.attach(m)
      engine.connect(p, to: tp, format: format)
      engine.connect(tp, to: m, format: format)
      engine.connect(m, to: engine.mainMixerNode, format: format)
      pool.append((p, tp, m))
    }
  }

  func start(plan: EscalationPlan, elapsedMs: Double) {
    stop()
    self.plan = plan
    scheduledUntil = elapsedMs + 10 * 60_000
    events = EventScheduler.schedule(plan, untilMs: scheduledUntil)
    nextEvent = events.firstIndex { Double($0.atMs) >= elapsedMs } ?? events.count
    engine.mainMixerNode.outputVolume = 0
    smoothed = 0
    do { try engine.start() } catch { AlarmStore.shared.diag("audio engine start FAILED: \(error)") }
    update(elapsedMs: elapsedMs, audible: true, walking: false)
  }

  /// Called every ~50 ms from the ring controller.
  func update(elapsedMs: Double, audible: Bool, walking: Bool) {
    guard let plan else { return }
    if !engine.isRunning { try? engine.start() }
    let stage = Timeline.stageAt(plan, elapsedMs)
    if stage.id != currentStage { switchBeds(stage); currentStage = stage.id }
    if elapsedMs + 60_000 > scheduledUntil { extend(plan) }
    while nextEvent < events.count && Double(events[nextEvent].atMs) <= elapsedMs {
      trigger(events[nextEvent]); nextEvent += 1
    }
    let target = audible ? Float(Timeline.gainAt(plan, elapsedMs, walking: walking)) : 0
    smoothed += (target - smoothed) * 0.3
    engine.mainMixerNode.outputVolume = smoothed
    duck = min(1, duck + 0.02)
    for (id, var b) in beds {
      b.level += (b.target - b.level) * 0.1
      b.node.volume = b.gain * b.level * duck
      if b.target == 0 && b.level < 0.01 { b.node.stop(); engine.detach(b.node); beds[id] = nil } else { beds[id] = b }
    }
  }

  func stop() {
    for b in beds.values { b.node.stop(); engine.detach(b.node) }
    beds = [:]
    pool.forEach { $0.player.stop() }
    engine.stop()
    plan = nil; currentStage = nil
  }

  func playVictory() {
    guard let url = bundle.url(forResource: "victory_chime", withExtension: "wav"),
          let player = try? AVAudioPlayer(contentsOf: url) else { return }
    player.volume = 0.6
    player.play()
    victoryPlayer = player
  }
  private var victoryPlayer: AVAudioPlayer?

  private func extend(_ plan: EscalationPlan) {
    let lastFired = nextEvent > 0 ? events[nextEvent - 1].atMs : -1
    let firedAtSameMs = events[0..<nextEvent].filter { $0.atMs == lastFired }.count
    scheduledUntil += 10 * 60_000
    events = EventScheduler.schedule(plan, untilMs: scheduledUntil)
    let first = events.firstIndex { $0.atMs >= lastFired } ?? events.count
    nextEvent = lastFired < 0 ? first : min(events.count, first + firedAtSameMs)
  }

  private func switchBeds(_ stage: Stage) {
    for id in beds.keys { beds[id]?.target = 0 }
    for bed in stage.beds {
      if beds[bed.sample] != nil { beds[bed.sample]?.target = 1; continue }
      guard let buf = buffer(bed.sample) else { continue }
      let node = AVAudioPlayerNode()
      engine.attach(node)
      engine.connect(node, to: engine.mainMixerNode, format: format)
      node.pan = Float(bed.pan)
      node.volume = 0
      node.scheduleBuffer(buf, at: nil, options: .loops)
      node.play()
      beds[bed.sample] = (node, Float(bed.gain), 1, 0)
    }
  }

  private func trigger(_ e: ScheduledEvent) {
    guard let buf = buffer(e.sample) else { return }
    let voice = pool[poolIndex]
    poolIndex = (poolIndex + 1) % pool.count
    voice.player.stop()
    voice.pitch.pitch = Float(e.pitch * 100) // cents
    voice.mixer.pan = Float(e.pan)
    voice.mixer.volume = Float(e.gain)
    voice.player.scheduleBuffer(buf, at: nil, options: [])
    voice.player.play()
    if e.role == "boom" || e.role == "guaranteed" { duck = 0.35 }
  }

  /// Loads WalkUpSounds.bundle/<id>.wav once, converted to the engine format. Missing files are skipped.
  private func buffer(_ id: String) -> AVAudioPCMBuffer? {
    if let b = buffers[id] { return b }
    if missing.contains(id) { return nil }
    guard let url = bundle.url(forResource: id, withExtension: "wav"), let file = try? AVAudioFile(forReading: url) else {
      missing.insert(id)
      NSLog("[WalkUp] missing sample \(id)")
      return nil
    }
    guard let src = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)),
          (try? file.read(into: src)) != nil else { missing.insert(id); return nil }
    let out: AVAudioPCMBuffer
    if src.format == format {
      out = src
    } else {
      guard let converter = AVAudioConverter(from: src.format, to: format) else { missing.insert(id); return nil }
      let capacity = AVAudioFrameCount(Double(src.frameLength) * format.sampleRate / src.format.sampleRate) + 1024
      guard let dst = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { missing.insert(id); return nil }
      var fed = false
      _ = converter.convert(to: dst, error: nil) { _, status in
        if fed { status.pointee = .endOfStream; return nil }
        fed = true; status.pointee = .haveData; return src
      }
      out = dst
    }
    buffers[id] = out
    return out
  }
}
