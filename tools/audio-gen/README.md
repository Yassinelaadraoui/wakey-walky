# audio-gen

Synthesizes every Walk-Up sound from code (CC0). Plain Node 18+, no dependencies.

```
npm run audio         # regenerate all files
npm run audio:check   # verify every catalog id has a recipe
```

- `dsp.mjs`: oscillators, noise, biquad filters, reverb, seamless-loop helper
- `sounds.mjs`: one recipe per id in `src/domain/escalation/catalog.ts`
- `encode.mjs`: 16-bit WAV and CAF writers
- `generate.mjs`: renders, normalizes (beds -3 dBFS, one-shots -1 dBFS), writes
  `modules/walkup/assets/audio/*.wav` + `manifest.json` and `modules/walkup/ios/Sounds/walkup_*.caf`

To add a sound: add the id to the catalog, add a recipe with the same name, run `npm run audio`.
The asset test (`src/domain/escalation/__tests__/assets.test.ts`) fails until both exist.
Phone speakers reproduce little below ~300 Hz, so low sounds need mid-band content to be heard.
