# walkup-native

Local Expo module (`modules/walkup`) that runs everything that must work at ring time without JavaScript. JS talks to it through the contract in `src/platform/types.ts`. It registers as `WalkUp` and emits `onSession` events.

## Android (Kotlin), Milestone 4

| File | Role |
|---|---|
| `core/*.kt` | Pure-Kotlin ports of the domain logic (schedule, escalation timeline and event scheduler, step filter, ring state machine). No Android imports. |
| `alarm/AlarmScheduler.kt` | `AlarmManager.setAlarmClock()` for the next occurrence of every alarm. Falls back to inexact if exact alarms are revoked. |
| `alarm/Receivers.kt` | Fire → ring service; boot / locked boot / app update / time / time-zone → reschedule; watchdog → resume; notification swiped → re-post. |
| `alarm/AlarmStore.kt` | Native mirror of alarms, ring config, the live session (for resume after kill or reboot) and pending wake logs. Lives in device-protected storage. |
| `alarm/RingService.kt` | Foreground service (`mediaPlayback`) that owns a ring session: state machine, wake lock, audio focus / call detection, full-screen notification, persistence and the 60 s watchdog alarm. |
| `alarm/AudioEngine.kt` | AudioTrack mixer on `USAGE_ALARM`: looping beds, seeded randomized one-shots with pan, pitch and gain, booms that duck the beds, a soft clipper, speaker-only routing and alarm-stream volume restore. |
| `alarm/Effects.kt` | Escalating haptics, war-mode torch strobe (~2.5 Hz), and the step sensor (`TYPE_STEP_COUNTER`, falling back to `TYPE_STEP_DETECTOR`, plus the accelerometer for anti-cheat). |
| `alarm/WalkUpModule.kt` | Expo module bridge, permissions, and the show-when-locked / turn-screen-on flags while ringing. |

### Verifying without a full app build

```bash
cd modules/walkup/core-tests && gradle test
```

This compiles `core/` on the plain JVM and checks it against `/test-vectors`. The Kotlin war-mode schedule, gain ramp, alarm times (including DST) and RNG must match the JS output exactly.

In a full Android build (`npx expo prebuild && cd android && ./gradlew :walkup-native:testDebugUnitTest`), the same tests run inside the module.

## iOS (Swift), Milestone 5

Pod `WalkUpNative` (`ios/WalkUpNative.podspec`, iOS 16.4+), autolinked via `expo-module.config.json`
(module `WalkUpModule`, app delegate subscriber `WalkUpAppDelegate`).

| File | Role |
| --- | --- |
| `Core/*.swift` | Pure ports of the JS domain (RNG, plan, escalation scheduler, step filter, ring session, schedule). Must match `test-vectors/`. |
| `AlarmStore.swift` | UserDefaults persistence: alarms, config, AlarmKit id map, ring session, wake log. |
| `AlarmKitScheduler.swift` | iOS 26+: one AlarmKit alarm per Walk-Up alarm. System **Stop** runs `StopAlarmIntent`, which re-arms a one-shot 8 s later unless the walk was completed or auto-stop was reached. **Walk to stop** opens the app. |
| `NotificationScheduler.swift` | iOS < 26: a chain of time-sensitive notifications every 30 s (budget 64 pending), sounds escalate per stage. |
| `RingController.swift` | In-app ring session: AVAudioEngine mixer, CMPedometer from fire time, CoreHaptics, torch, interruptions, forced speaker, watchdog. |
| `AudioEngine.swift` | 12-voice player pool (time-pitch + per-voice mixer for pan). Reads `WalkUpSounds.bundle/<id>.wav`. |
| `SoundInstaller.swift` | Copies `walkup_*.caf` into `Library/Sounds` at launch (required for notification/AlarmKit sounds). |
| `WalkUpModule.swift` | Expo bridge implementing `src/platform/types.ts`. |
| `WalkUpAppDelegate.swift` | Notification delegate, BG app refresh (`com.walkup.refresh`), session resume after a kill. |

`app.plugin.js` (registered in `app.json`) adds: motion and AlarmKit usage strings, background modes
`audio` + `fetch`, the BG task id, the time-sensitive entitlement (`criticalAlerts: true` adds the
critical-alerts entitlement, which needs Apple approval), deployment target 16.4, and the app-target
`WalkUpAppIntents.swift` that includes `WalkUpIntentsPackage`.

### Verifying

No Swift toolchain was available while writing this code, so **none of the Swift has been compiled yet**.
On a Mac: `cd ios-core-tests && swift test` runs the Core ports against the shared vectors. Without a Mac,
build with EAS (`eas build -p ios --profile development`) and fix any compile errors it reports.

### iOS limitations

- AlarmKit's system Stop button can't be hidden. Stopping it only pauses the alarm: it re-arms 8 s later
  until steps are walked, or until auto-stop.
- iOS < 26: notifications can't play continuously while the app is closed. Each one plays a short sound
  (up to 30 s) and the chain repeats every 30 s. Silent mode / Focus can mute them unless critical alerts are approved.
- Apps can't raise the system volume. The in-app session plays at the configured share of the current volume.
- Force-quitting the app on iOS < 26 cancels BG refresh. Pending notifications still fire.
- Step counting needs Motion & Fitness permission. If denied, the math fallback is offered.
- App Intents in a static pod rely on the generated app-target package. If the Stop intent doesn't run,
  check that `WalkUpAppIntents.swift` is in the app target after prebuild.
