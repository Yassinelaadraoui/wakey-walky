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

## iOS (Swift)

Milestone 5.
