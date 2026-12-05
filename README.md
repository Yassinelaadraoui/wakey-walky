# Walk-Up

An alarm clock you can only silence by walking. If you ignore it, it escalates from a gentle music box to a full "war mode" soundscape.

> Status: **Milestone 3 of 7**. Domain logic, SQLite storage, app state and every screen are built. Until the native modules land (Milestones 4-5) the app runs on a JS **dev simulator**: alarms tick through the stages silently and you add fake steps with a dev button. Audio assets and the full README come later.

## Stack

Expo (SDK 58, prebuild / dev client) · React Native 0.88 · TypeScript · Zustand · expo-sqlite · local Expo Modules in Swift and Kotlin (Milestones 4-5).

## Layout

```
src/domain/       pure TypeScript business rules (no React, no native)
  alarm/            Alarm model, next-occurrence rules (DST, time zones), factory/validation
  escalation/       EscalationPlan builder, gain/stage timeline, randomized event scheduler, sample catalog
  steps/            StepFilter: baseline delta, cadence + accelerometer anti-cheat
  safety/           volume caps, auto-stop, emergency stop, dismissability check, math fallback
  stats/            streaks, averages
  ring/             ring session state machine, ring-screen messages
src/app/           expo-router screens: list, editor, ring, victory, settings, stats, onboarding
src/data/          expo-sqlite migrations and repositories
src/presentation/  Zustand store, components, theme
src/platform/      JS <-> native contract (types.ts) and the dev simulator
test-vectors/      JSON fixtures the Kotlin and Swift ports must reproduce exactly
```

## Running the UI now

```bash
npm install
npx expo start        # open in Expo Go; uses the dev simulator
```

In the alarm editor, "Dev: ring this alarm now" starts a simulated ring; on the ring screen, "Dev: +5 fake steps" walks for you.

## Scripts

```bash
npm install
npm test               # all unit tests (runs in Europe/London so DST cases are deterministic)
npm run test:tz        # scheduling suite under London, New York, Tokyo and Lord Howe time zones
npm run typecheck
npm run test-vectors   # regenerate test-vectors/*.json after an intentional logic change
```
