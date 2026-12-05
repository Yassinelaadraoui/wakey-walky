import Foundation

/// Port of src/domain/alarm/schedule.ts using Calendar. `days` uses 0 = Sunday; empty = one-time.
public enum Schedule {
  public static func nextOccurrence(hour: Int, minute: Int, days: [Int], after now: Date, timeZone: TimeZone = .current) -> Date? {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = timeZone
    let today = cal.startOfDay(for: now)
    for offset in 0...7 {
      guard let day = cal.date(byAdding: .day, value: offset, to: today) else { continue }
      let weekday = cal.component(.weekday, from: day) - 1 // Calendar: Sunday = 1
      if !days.isEmpty && !days.contains(weekday) { continue }
      var comps = cal.dateComponents([.year, .month, .day], from: day)
      comps.hour = hour
      comps.minute = minute
      // DST gap: Calendar moves a nonexistent time forward (01:30 -> 02:30) and picks the
      // first instant for a repeated time, matching the JS and Kotlin behaviour.
      guard let fire = cal.date(from: comps) else { continue }
      if fire > now { return fire }
    }
    return nil
  }

  public static func upcoming(hour: Int, minute: Int, days: [Int], after now: Date, count: Int, timeZone: TimeZone = .current) -> [Date] {
    var out: [Date] = []
    var cursor = now
    while out.count < count, let next = nextOccurrence(hour: hour, minute: minute, days: days, after: cursor, timeZone: timeZone) {
      out.append(next)
      if days.isEmpty { break }
      cursor = next
    }
    return out
  }
}
