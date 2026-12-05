import Foundation

/**
 * Notification and AlarmKit sounds must live in the main bundle or in
 * <app container>/Library/Sounds. The pod's WalkUpSounds.bundle is neither, so on
 * every launch the walkup_*.caf files are copied into Library/Sounds when missing
 * or out of date (size changed). Runs before any alarm is (re)scheduled.
 */
enum SoundInstaller {
  static func install() {
    let fm = FileManager.default
    let podBundle = Bundle(for: AlarmStore.self)
    guard let soundsBundleURL = podBundle.url(forResource: "WalkUpSounds", withExtension: "bundle"),
          let soundsBundle = Bundle(url: soundsBundleURL),
          let library = fm.urls(for: .libraryDirectory, in: .userDomainMask).first else { return }
    let target = library.appendingPathComponent("Sounds", isDirectory: true)
    try? fm.createDirectory(at: target, withIntermediateDirectories: true)
    let cafs = soundsBundle.urls(forResourcesWithExtension: "caf", subdirectory: nil) ?? []
    for src in cafs where src.lastPathComponent.hasPrefix("walkup_") {
      let dst = target.appendingPathComponent(src.lastPathComponent)
      let srcSize = (try? fm.attributesOfItem(atPath: src.path)[.size] as? NSNumber)??.intValue
      let dstSize = (try? fm.attributesOfItem(atPath: dst.path)[.size] as? NSNumber)??.intValue
      if dstSize != nil && dstSize == srcSize { continue }
      try? fm.removeItem(at: dst)
      try? fm.copyItem(at: src, to: dst)
    }
  }
}
