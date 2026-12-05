# Manual QA checklist

Run on a real device with a development or preview build (not Expo Go, and not a simulator:
the pedometer, AlarmKit and the full-screen intent need real hardware).

Suggested devices: one Pixel (stock Android 14+), one Samsung or Xiaomi (aggressive battery
management), one Android 8 or 9 device, one iPhone on iOS 26+, and one iPhone on iOS 17 or 18.

Record for each run: device, OS version, build, date, pass/fail, notes.
Tip: set escalation speed to **Fast** while testing, so war mode arrives in 1.5 minutes.

## 1. First launch and permissions

- [ ] Onboarding shows on first launch and walks through every permission.
- [ ] Every permission row shows the correct state, and "Open settings" lands on the right system screen.
- [ ] Android 13+: notification permission prompt appears.
- [ ] Android 14+: full-screen intent toggle is reachable, and its state updates after returning to the app.
- [ ] Android: "Alarms & reminders" (exact alarms) shows granted (`USE_EXACT_ALARM`).
- [ ] Android: battery-optimization exemption request works, and maker tips appear on Xiaomi/Samsung/Huawei/OnePlus.
- [ ] iOS 26+: AlarmKit authorization prompt appears.
- [ ] iOS: Motion & Fitness prompt appears the first time steps are needed.
- [ ] Deny motion: creating a steps alarm is blocked or switched to math, never saved as un-dismissable.

## 2. Alarm editor

- [ ] Create, edit, duplicate, delete, enable/disable alarms. The list order and the "next alarm" countdown are correct.
- [ ] Repeat: once, every day, weekdays, weekends, custom days. Labels read correctly.
- [ ] Step goal stepper is clamped to 10–1000.
- [ ] Max volume can't exceed 80% unless "full volume" is enabled in Settings (which shows the hearing warning).
- [ ] There is no snooze option anywhere.
- [ ] Preview plays for at most 10 s and stops by itself.

## 3. Ringing (screen on, app open)

- [ ] The alarm fires within the same minute.
- [ ] Stages escalate in order: Gentle → Annoyed → Alarmed → War, and the stage name on the ring screen matches what you hear.
- [ ] Volume ramps smoothly, with no clicks at loop points.
- [ ] War mode has beds (siren, rotor, static) plus random explosions, gunfire, bomb whistles followed by impacts, carpet bombing and jet flybys.
- [ ] Haptics get stronger with each stage.
- [ ] War mode screen flash and torch strobe stay at or below ~2.5 Hz. With photosensitivity mode ON, there is no flash and no torch.
- [ ] "Skip to war" setting: the alarm starts in war mode with a ~5 s fade-in.
- [ ] Walking counts steps, and the progress ring fills. Shaking the phone by hand does not count (anti-cheat).
- [ ] Reaching the goal plays the victory chime, then shows the victory screen, and the alarm is logged in Stats.
- [ ] Audio keeps playing through the loudspeaker with Bluetooth headphones connected.

## 4. Ringing from the background, locked or killed

- [ ] Screen locked: the alarm rings and shows on the lock screen (Android full-screen; iOS AlarmKit UI or notification).
- [ ] App swiped away from recents: the alarm still rings.
- [ ] Android: force-stop from system settings is a known exception (Android cancels the alarms). Note the behaviour only.
- [ ] Phone rebooted with an alarm set: the alarm still rings (Android: also before first unlock).
- [ ] Android: kill the ring service mid-ring (`adb shell am kill com.walkup.alarm`): it resumes within ~60 s, and the step count and stage are kept.
- [ ] Android: swipe the ringing notification away: it comes back.
- [ ] iOS keep-open mode: set an alarm, lock the phone with the app in the background and the ringer on silent. It rings in the app at the set time with no slider, and the media volume goes up. A minute later no system alarm appears.
- [ ] iOS keep-open mode: after walking, the media volume goes back to where it was, and the next day's alarm is still scheduled (Settings > Diagnostics).
- [ ] iOS: swipe the app away with an alarm set: the system alarm rings one minute after the set time.
- [ ] iOS 26+: press the system **Stop** button: the alarm rings again ~3 s later until the steps are walked.
- [ ] iOS 26+: "Walk to stop" opens the app with steps already counting from the fire time.
- [ ] iOS 16.4–25: notifications repeat every ~30 s with louder stage sounds, and tapping one opens the ring screen.
- [ ] iOS: with the ringer switch on silent, note the behaviour per iOS version (AlarmKit should ring; the notification chain may not).

## 5. Interruptions

- [ ] An incoming phone call pauses the alarm audio. It resumes after the call, and the ring time limit still counts.
- [ ] Another app playing audio is ducked or stopped while the alarm rings.
- [ ] Changing the volume with hardware keys during the ring respects the cap.
- [ ] Low battery / battery saver on: the alarm still rings.

## 6. Safety

- [ ] Auto-stop (default 15 min) ends the ring and logs "auto-stopped". Try 5 min to save time.
- [ ] The emergency stop control appears only after 10 min, and requires a continuous 10 s hold. Releasing early resets it.
- [ ] Math fallback: an alarm set to math shows problems instead of steps, and solving them dismisses it.
- [ ] Device without a step sensor (or motion denied at ring time): the alarm is still dismissable.
- [ ] The global max volume in Settings caps every alarm.

## 7. Time and date changes

- [ ] Change the time zone with an alarm set: it rings at the same local wall-clock time in the new zone.
- [ ] Set the device date/time manually past the alarm: there is no ring storm, and the next occurrence is rescheduled.
- [ ] DST spring forward: an alarm set inside the skipped hour rings at the first valid minute after it.
- [ ] DST fall back: an alarm inside the repeated hour rings once, not twice.
- [ ] A "once" alarm disables itself after ringing. A repeating one shows its next date.

## 8. Data and app updates

- [ ] Alarms, settings and stats survive an app restart and an app update (install a newer build over the old one).
- [ ] Stats: streak, average steps and average time to dismiss look right after 3+ wake-ups.
- [ ] Uninstall and reinstall: no ghost alarms ring.

## 9. Accessibility and UI

- [ ] TalkBack / VoiceOver: the ring screen announces the stage, steps remaining and the emergency stop.
- [ ] Large font size: no clipped text on the list, editor or ring screens.
- [ ] Ring screen buttons are at least 44 pt.

## Sign-off

| Device | OS | Build | Tester | Date | Result |
|---|---|---|---|---|---|
| | | | | | |
