# Sample tuning audit

We checked the published original Soft Choir, Workshop Kit, and SNESology Retro Kit. We verified the preset and sample bytes against their catalog digests before decoding them. We also measured the 165 sample zones in the local release catalog for Aspirin, FluidR3 GM, and GeneralUser GS. The comparison uses each zone’s stored root and cents at A4 = 440 Hz.

| Source | Result |
| --- | --- |
| Hosted Soft Choir | A3 measured 220.01 Hz, within 0.1 cent of its stored tuning. |
| Hosted Workshop and SNESology Retro kits | All seven hits returned no stable pitch after the tuner hardening. Their MIDI keys remain trigger assignments. |
| Release catalog | 156 of 165 zones produced stable estimates. Of those, 136 were within 10 cents and 153 were within 25 cents. The median absolute difference was 2.76 cents. |

The higher register exposed the old 2 kHz search limit. Expanding the search, refining high notes across repeated periods, and requiring agreement across four windows reduced discrepancies greater than three semitones from ten to two. The remaining octave flags are nylon guitar E2 and orchestral harp C♯3. Both recordings contain energy at the stored root, while the octave harmonic is 16–20 dB louder in the checked windows. Retain the stored roots until a listening check establishes a correction.

The largest confirmed same-note offset was FluidR3’s Acoustic Grand Piano C8 at about +26 cents relative to its stored calibration. Consider adjusting that zone or other piano zones for a project that needs tighter tuning. This rollout leaves the existing catalog revisions intact.

## Rendered harmony checks

We rendered an A-major chord with a sampled A3 and synthesized C♯4 and E4 at both tuning references. With the sample correctly calibrated, each voice matched its target. At A4 = 432 Hz the three measured frequencies were 216.000, 272.143, and 323.634 Hz. Removing the sample’s calibration made A3 about 11 cents flat. Mixing 432 Hz and 440 Hz track references produced both 216 Hz and 220 Hz in an A3 unison, causing four beats per second.

FluidR3 piano C8 measured about 27 cents sharp in both the attack and sustained loop. A♭7 measured about 20 cents sharp in the attack and 22 cents in the loop. Those zones are candidates for individual calibration. The nylon guitar E2 still rendered close to its stored root despite its stronger octave harmonic.

Two playback behaviors need follow-up. The sample preview uses the song’s initial tuning when a track uses its own tuning. An open sampler can also fall back to an oscillator when a note lands outside every mapped zone. Make preview follow the selected track and give unmapped keys explicit behavior distinct from missing-sample fallback.

Songwalker uses equal temperament at either tuning reference. An equal-tempered major third is about 14 cents sharper than a pure 5:4 third. An explicit pure-interval option would let sustained pads use those ratios without changing the tuning of existing songs.
