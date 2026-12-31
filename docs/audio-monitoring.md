# Listening, compression, and loudness

Use **Settings → Audio output → Boost quiet song playback** to hear a quiet mix while auditioning. It puts a stereo compressor on the song's listening path with a −20 dBFS threshold, 2:1 ratio, soft knee, and automatic makeup gain of about 6 dB on quiet passages. The listening volume applies after compression. Live instrument audition has a separate **Audition gain** control in **Instruments** and shares the final output limiter with the song. Lower the audition level if the pad masks the song, then use the main Volume to set the combined listening level. Boost is off by default and requires the limiter. The setting is stored in the current browser.

The **Visualizer** dock above the piano shows input and output true peaks on the combined listening bus, including live audition. The stereo-linked limiter uses 4× peak detection and 4 ms of lookahead with a −2 dBTP ceiling. The history and footer show the same peak units. The footer also shows compressor gain reduction before makeup gain when playback boost is on.

## Audition the first call of a track

Select a track call in Arrange, Tracker, or Piano Roll. Open **Play options** and choose **Play first call** or **Loop first call**. Either action starts at the first audible note of the earliest playable call and includes any child calls it starts. Select a later appearance and use **Play call** or **Loop call** under **Selection** when you want that particular occurrence.

**Play first call** lets echo and reverb finish after the call ends. **Loop first call** returns to the first note at each boundary. The audition uses the song's tempo, tuning, and effects and leaves its source intact.

**Settings → Playback → Ignore instrument Solo during track audition** is off by default and remembered in this browser. Turn it on to hear instruments excluded by the song's Solo during an audition. Explicit Mute still applies, and regular playback and exports still honor the song's Solo.

## Hear the compressor in Synth Audition Bank

At about **0:35**, the Bright Sweep plays a dry chord phrase. At **0:41**, it repeats the same notes at the same instrument gain with a 3:1 track compressor and 5.5 dB of makeup gain. Both passes share the song's −2 dBTP ceiling. Leave **Boost quiet song playback** off for the comparison so you hear the compressor written in the song.

The saw's cutoff envelope sweeps from roughly 3 kHz to 18 kHz at 44.1 and 48 kHz. The Hollow Reed that follows uses a square wave, less resonance, and a slower opening. Select either patch in the Instruments rack to audition the synth itself. The compressor belongs to the comparison track and is heard during song playback.

## Retro Saw Blade

The final phrase starts around **0:53**. It plays overlapping notes through a resonant saw, a 280 ms echo and a very light reverb. The track's cutoff curve demonstrates the full range without a controller. The song uses its explicit **track.effects** array for the echo and reverb. The library preset applies the same effects during live audition.

In **Instruments → Browse presets**, select **Retro Saw Blade** from either the Songwalker or SNESology catalog filter. Hold a note and move the mod wheel (MIDI CC1) to open the filter. Play the next note before you release the first one to glide to the new pitch without restarting the envelope. A gap starts a fresh note. CC1 affects live audition unless you map it to another destination with MIDI Learn.

In source, an oscillator can opt in with **glide** in seconds and **modWheelCutoff** in cutoff steps. Score playback uses the shorter of the glide setting and the notes' overlap. Each track call has its own glide state. The audition bank stores all eleven patches and their sample assets in one portable archive.

## Retro low end

- **1:03 · Voltage Kick.** A fast sine pitch drop makes the transient. The body settles to the played note. Start on A1 for a 54 Hz thump in this song's tuning.
- **1:08 · Sub Dive.** A slower downward sweep into a sustained sub, with a few quiet harmonics to help the note carry on smaller speakers.
- **1:14 · Octave Pulse Bass.** A square wave with a short resonant filter sweep. Play short, syncopated notes around A1–A2. The mod wheel can open its cutoff in live audition.
- **1:19 · Combined groove.** The bass enters between kick hits and the sub joins near the end. The combined phrase uses a lower level for each part and keeps the same final true-peak limiter.

All three patches are generated in real time. In **Instruments → Browse presets**, they appear under both edition filters.

## Detuned Subline

The last phrase starts around **1:29**. The main oscillator stays in tune while two quieter copies sit 17 cents to either side, making the held sub move audibly without losing its centre. The phrase adds a 300 ms echo and a light, damped room. Live audition uses the same effects and opens the low-pass filter with MIDI CC1.

Start on **A1** and raise the wheel while the note is held. Play **E2** before releasing **A1** to glide up. Release **E2** while keeping **A1** down to glide back. A lead uses one voice per instrument within a track call, and echo and room tails continue across pitch changes. Pads, keys and the other polyphonic presets keep each note's attack and release independent.

Use `unisonDetune` in cents to set the width around the tuned centre. A positive `glide` enables monophonic legato for an oscillator. In a song, the first onset wins when multiple notes start on the same beat. `modWheelCutoff` sets the wheel depth for the configured resonant cutoff or low-pass filter. The default is one octave of opening when a cutoff exists, and a depth of zero disables the mapping. The mod wheel leaves the written settings intact.

## Calibrate audition gain

Open **Instruments** and select the sound you want to play. Click **Calibrate with a chord**, then play and hold your loudest expected chord for about three seconds on the piano or a MIDI controller. Songwalker measures the audition signal before its gain trim and independently of song playback. The trim aims for −4 dBTP for that chord at full listening volume, up to 800%. It stays fixed until you adjust it or calibrate again and is saved in the current browser.

**Limit playback and live audition** protects gain above 100%. The app caps playback of the audition bus at unity gain when the limiter is unavailable or bypassed. The trim and calibration affect listening only. Instrument settings, song playback gain, and exports stay independent.

## Where to compress

- **Song master.** For a loudness change that follows the song into playback and WAV export, use **Instruments → Effects → Apply gentle master compression**, then **Analyze & apply gain**. Change the master settings under **Song effects** as needed. Start with light gain reduction and compare processed and bypassed playback at the same perceived loudness.
- **Individual instruments or tracks.** Compress only sources whose dynamics need it. Set the relative levels first. A per-voice processor acts on each played note, while a track compressor should hear the summed instrument and stereo effects. For drums, consider a slower attack to keep the initial hit and adjust release to the tempo. For sleep presets, preserve fades and favor steady levels with light processing.
- **Final peaks.** Let the compressor and makeup gain set the feel, then use the limiter for rare peaks. Sustained limiter reduction or audible pumping is a reason to lower makeup gain or rebalance the mix.

## Effect and quality improvements to consider

1. Offer level-matched A/B, gain-reduction meters, and before-and-after short-term LUFS and true peak. These are the fastest checks for whether a change helped.
2. Add shared Rust track or group dynamics with stereo linking and a detector high-pass filter. Verify seeks, export parity, and held voices. A detector filter can keep bass from driving unwanted compression across the rest of the mix.
3. Add parallel compression and sidechain ducking once routing and latency compensation are available. For mix QA, measure true peaks, sustained limiting, DC offset, and mono compatibility in the exported audio. Flag outliers for listening review before applying automatic corrections.
