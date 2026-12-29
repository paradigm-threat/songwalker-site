# Sample tuning audit

We checked the published original Soft Choir, Workshop Kit, and SNESology Retro Kit. We verified the preset and sample bytes against their catalog digests before decoding them. We also measured the 165 sample zones in the local release catalog for Aspirin, FluidR3 GM, and GeneralUser GS. The comparison uses each zone’s stored root and cents at A4 = 440 Hz.

| Source | Result |
| --- | --- |
| Hosted Soft Choir | A3 measured 220.01 Hz, within 0.1 cent of its stored tuning. |
| Hosted Workshop and SNESology Retro kits | All seven hits returned no stable pitch after the tuner hardening. Their MIDI keys remain trigger assignments. |
| Release catalog | 156 of 165 zones produced stable estimates. Of those, 136 were within 10 cents and 153 were within 25 cents. The median absolute difference was 2.76 cents. |

The higher register exposed the old 2 kHz search limit. Expanding the search, refining high notes across repeated periods, and requiring agreement across four windows reduced discrepancies greater than three semitones from ten to two. The remaining octave flags are nylon guitar E2 and orchestral harp C♯3. Both recordings contain energy at the stored root, while the octave harmonic is 16–20 dB louder in the checked windows. Retain the stored roots until a listening check establishes a correction.

The largest confirmed same-note offsets came from three upper zones of FluidR3’s Acoustic Grand Piano. The calibration below adjusts their recorded pitch metadata.

## Rendered harmony checks

We rendered an A-major chord with a sampled A3 and synthesized C♯4 and E4 at both tuning references. With the sample correctly calibrated, each voice matched its target. At A4 = 432 Hz the three measured frequencies were 216.000, 272.143, and 323.634 Hz. Removing the sample’s calibration made A3 about 11 cents flat. Mixing 432 Hz and 440 Hz track references produced both 216 Hz and 220 Hz in an A3 unison, causing four beats per second.

We verified the piano sample digests, then measured the same samples through Songwalker before and after calibration. Measurements were the same at both reference pitches. Positive source offsets tell the sampler that the recording is sharp and lower its playback rate.

| FluidR3 piano zone | Source offset | Attack and sustain before | Attack and sustain after |
| --- | ---: | ---: | ---: |
| E♭7 | +16.0 cents | +13.50, +15.88 cents | −2.50, −0.13 cents |
| A♭7 | +21.7 cents | +19.50, +21.63 cents | −2.13, 0.00 cents |
| C8 | +26.7 cents | +27.00, +26.75 cents | +0.25, 0.00 cents |

Rebuild archives that embed this preset when adopting the revised catalog. The nylon guitar E2 still rendered close to its stored root despite its stronger octave harmonic.

Sample preview follows the selected note’s tuning or the first note in the selected call. With no note or call tuning to use, preview uses the song reference. Fixed-pitch hits play at their recorded pitch. A loaded sampler leaves unmapped keys silent. An unavailable preset still uses the configured fallback.

Songwalker uses equal temperament at either tuning reference. An equal-tempered major third is about 14 cents sharper than a pure 5:4 third. An explicit pure-interval option would let sustained pads use those ratios without changing the tuning of existing songs.
