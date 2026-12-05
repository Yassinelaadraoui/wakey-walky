# Walk-Up

An alarm clock you can only silence by walking. If you ignore it, it escalates from a gentle music box to a full "war mode" soundscape.

> Status: **Milestone 2 of 7**. The core domain logic (scheduling, escalation engine, step anti-cheat, safety rules, stats) is implemented and tested. UI, native modules, audio assets and the full README come in later milestones. See the design doc for the plan.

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
src/data/          (M3) SQLite repositories
src/presentation/  (M3) screens, stores, theme
src/platform/      (M3-5) typed facades over native modules
test-vectors/      JSON fixtures the Kotlin and Swift ports must reproduce exactly
```

## Scripts

```bash
npm install
npm test               # all unit tests (runs in Europe/London so DST cases are deterministic)
npm run test:tz        # scheduling suite under London, New York, Tokyo and Lord Howe time zones
npm run typecheck
npm run test-vectors   # regenerate test-vectors/*.json after an intentional logic change
```
