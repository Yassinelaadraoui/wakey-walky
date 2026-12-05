import AVFoundation
import Foundation
import MediaPlayer
import UIKit
#if canImport(AlarmKit)
import AlarmKit
#endif

/**
 * "Keep-open" mode: rings in the app with no system slider.
 *
 * While any alarm is set, a silent audio loop (playback category, mixed with
 * other audio) keeps the app running in the background. A 1 s timer checks the
 * alarm times and, when one is due, starts the in-app ring session (which plays
 * through the silent switch, like any playback app).
 *
 * The system alarm (AlarmKit on iOS 26+, the notification chain earlier) is
 * scheduled `backupDelay` later as a backup for when the app was closed or
 * killed. When the in-app ring starts, that occurrence's backup is cancelled
 * and the schedule is rebuilt once the backup time has passed.
 */
@MainActor
public final class KeepAlive {
  public static let shared = KeepAlive()
  public static let backupDelay: TimeInterval = 60

  private var player: AVAudioPlayer?
  private var timer: Timer?
  private var targets: [(id: String, at: Date)] = []
  private var oneShots: [String: Date] = [:]
  private var fired = Set<String>()
  private var observers: [NSObjectProtocol] = []
  private var savedVolume: Float?

  public var isRunning: Bool { player?.isPlaying == true }

  /// Recomputes the upcoming alarm times and starts or stops the silent loop.
  public func refresh() {
    let now = Date()
    // Look slightly back so an alarm that is due right now is not skipped.
    let from = now.addingTimeInterval(-Self.backupDelay + 5)
    var t: [(String, Date)] = []
    for spec in AlarmStore.shared.alarms {
      if let d = Schedule.nextOccurrence(hour: spec.hour, minute: spec.minute, days: spec.days, after: from) { t.append((spec.id, d)) }
    }
    oneShots = oneShots.filter { now.timeIntervalSince($0.value) < Self.backupDelay }
    for (id, d) in oneShots { t.append((id, d)) }
    targets = t.sorted { $0.1 < $1.1 }

    let ringing = RingController.shared.state?.active == true
    if targets.isEmpty || ringing {
      stopLoop()
    } else {
      startLoop()
    }
    if targets.isEmpty { timer?.invalidate(); timer = nil }
    else if timer == nil {
      timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated { self?.tick() }
      }
    }
  }

  /// Test alarm from Settings.
  public func addOneShot(alarmId: String, at: Date) {
    oneShots[alarmId] = at
    refresh()
  }

  private func tick() {
    let now = Date()
    for target in targets where target.at <= now {
      let key = "\(target.id)|\(Int64(target.at.timeIntervalSince1970))"
      if fired.contains(key) { continue }
      fired.insert(key)
      // Past the backup time the system alarm has taken over; don't ring twice.
      if now.timeIntervalSince(target.at) < Self.backupDelay - 5 { fire(target.id, at: target.at) }
      oneShots[target.id] = nil
    }
    if fired.count > 50 { fired = Set(fired.suffix(20)) }
    if targets.contains(where: { $0.at <= now }) { refresh() }
  }

  private func fire(_ alarmId: String, at: Date) {
    let store = AlarmStore.shared
    if let s = RingController.shared.state, s.active { return }
    let firedAt = at.timeIntervalSince1970 * 1000
    store.diag("keep-open ring: \(alarmId.prefix(8))")
    store.setOccurrenceStart(alarmId, firedAt)
    raiseVolume()
    RingController.shared.startFromAlarm(alarmId: alarmId, firedAt: firedAt)
    guard RingController.shared.state?.active == true else {
      store.diag("keep-open ring did not start; leaving the system backup in place")
      return
    }
    cancelBackup(alarmId)
  }

  // MARK: - Backup

  private func cancelBackup(_ alarmId: String) {
    let store = AlarmStore.shared
    store.needsResync = true
    #if canImport(AlarmKit)
    if #available(iOS 26.0, *), AlarmKitScheduler.authorizationState == "granted" {
      if let s = store.alarmKitIds[alarmId], let u = UUID(uuidString: s) { try? AlarmManager.shared.cancel(id: u) }
      AlarmKitScheduler.cancelTransients()
    }
    #endif
    Task { await NotificationScheduler.cancelChain(alarmId: alarmId) }
    // Put the system alarms back once this occurrence's backup time has passed.
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.backupDelay + 5) {
      Task { await WalkUpModule.resync() }
    }
  }

  // MARK: - Volume

  /// The in-app ring follows the media volume, so turn it up for the alarm (the safety
  /// cap still limits the ring's own gain) and put it back afterwards.
  private func raiseVolume() {
    let current = AVAudioSession.sharedInstance().outputVolume
    guard current < 1 else { return }
    savedVolume = current
    setSystemVolume(1)
  }

  public func restoreVolume() {
    guard let v = savedVolume else { return }
    savedVolume = nil
    setSystemVolume(v)
  }

  private func setSystemVolume(_ value: Float) {
    let view = MPVolumeView(frame: CGRect(x: -1000, y: -1000, width: 1, height: 1))
    guard let slider = view.subviews.compactMap({ $0 as? UISlider }).first else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { slider.value = value }
  }

  // MARK: - Silent loop

  private func startLoop() {
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
      try session.setActive(true)
    } catch {
      AlarmStore.shared.diag("keep-open audio session FAILED: \(error)")
    }
    if player == nil {
      player = try? AVAudioPlayer(data: Self.silentWav())
      player?.numberOfLoops = -1
      player?.volume = 1
      observe()
    }
    if player?.isPlaying != true {
      if player?.play() == true { AlarmStore.shared.diag("keep-open mode on (\(targets.count) alarm time(s))") }
      else { AlarmStore.shared.diag("keep-open loop FAILED to start") }
    }
  }

  private func stopLoop() {
    guard let p = player else { return }
    p.stop()
    player = nil
    observers.forEach(NotificationCenter.default.removeObserver); observers = []
    if RingController.shared.state?.active != true {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  private func observe() {
    let nc = NotificationCenter.default
    observers.forEach(nc.removeObserver)
    observers = [
      nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
        let type = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
        MainActor.assumeIsolated {
          guard let self, type == .ended, RingController.shared.state?.active != true else { return }
          AlarmStore.shared.diag("keep-open loop resumed after an interruption")
          self.player?.stop(); self.player = nil
          self.refresh()
        }
      },
      nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self, RingController.shared.state?.active != true else { return }
          self.player = nil
          self.refresh()
        }
      },
    ]
  }

  /// One second of 8 kHz mono 16-bit silence as a WAV file.
  static func silentWav() -> Data {
    let rate: UInt32 = 8000, samples: UInt32 = 8000
    let dataBytes = samples * 2
    var d = Data()
    func u32(_ v: UInt32) { var x = v.littleEndian; d.append(Data(bytes: &x, count: 4)) }
    func u16(_ v: UInt16) { var x = v.littleEndian; d.append(Data(bytes: &x, count: 2)) }
    d.append(contentsOf: Array("RIFF".utf8)); u32(36 + dataBytes)
    d.append(contentsOf: Array("WAVE".utf8))
    d.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1); u32(rate); u32(rate * 2); u16(2); u16(16)
    d.append(contentsOf: Array("data".utf8)); u32(dataBytes)
    d.append(Data(count: Int(dataBytes)))
    return d
  }
}
