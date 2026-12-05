# Audio licenses

Every sound in this folder and in `modules/walkup/ios/Sounds/` is **generated from code** by
`tools/audio-gen` (`npm run audio`). No recordings, sample packs or third-party audio were used.

The generated files and the generator are dedicated to the public domain under
**CC0 1.0 Universal** (https://creativecommons.org/publicdomain/zero/1.0/).
You can copy, modify and distribute them, even commercially, without asking permission.

| Files | How they are made |
| --- | --- |
| `gentle_*`, `annoyed_chime_*`, `victory_chime` | Additive synthesis: music-box tines and inharmonic bell partials, Schroeder/Freeverb-style reverb |
| `annoyed_melody_loop` | Band-limited square/triangle plucks with a closing low-pass filter |
| `annoyed_rooster_*` | Sawtooth through formant band-pass filters, pitch contour, saturation |
| `alarmed_*` | Band-limited square beeps, swept siren, detuned sawtooth horn chord |
| `war_airraid_loop`, `war_rotor_loop`, `war_static_loop` | Dual-tone swept square siren, filtered noise pulses, band-passed crackle |
| `war_explosion_*`, `war_artillery_*`, `war_bomb_boom_*`, `war_carpet_bomb_*` | Filtered pink/brown noise, swept sine thump plus its harmonics, saturation |
| `war_jet_flyby_1` | Filtered noise roar and a Doppler-shifted turbine whine |
| `war_mg_burst_*`, `war_ricochet_*` | Short band-passed noise shots; swept resonant noise and sine pings |
| `war_radio_shout_*` | Wordless formant "voice" with heavy distortion and squelch, no speech |
| `war_bomb_whistle` | Descending sine sweep, exactly 2.2 s |
| `ios/Sounds/walkup_*.caf` | 28 s mixes of the files above, at 24 kHz, for iOS notifications and AlarmKit |

Generation is deterministic (seeded per sample id), so re-running the script reproduces
byte-identical files. All `war_*` files go through a look-ahead limiter for extra loudness;
the app's volume cap still applies on top. `manifest.json` lists each file's duration and SHA-256.
