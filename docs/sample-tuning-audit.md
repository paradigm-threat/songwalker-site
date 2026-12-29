# Sample tuning audit

We checked the published original Soft Choir, Workshop Kit, and SNESology Retro Kit. We verified the preset and sample bytes against their catalog digests before decoding them. We also measured the 165 sample zones in the local release catalog for Aspirin, FluidR3 GM, and GeneralUser GS. The comparison uses each zone’s stored root and cents at A4 = 440 Hz.

| Source | Result |
| --- | --- |
| Hosted Soft Choir | A3 measured 220.01 Hz, within 0.1 cent of its stored tuning. |
| Hosted Workshop and SNESology Retro kits | All seven hits returned no stable pitch after the tuner hardening. Their MIDI keys remain trigger assignments. |
| Release catalog | 156 of 165 zones produced stable estimates. Of those, 136 were within 10 cents and 153 were within 25 cents. The median absolute difference was 2.76 cents. |

The higher register exposed the old 2 kHz search limit. Expanding the search, refining high notes across repeated periods, and requiring agreement across four windows reduced discrepancies greater than three semitones from ten to two. The remaining octave flags are nylon guitar E2 and orchestral harp C♯3. Both recordings contain energy at the stored root, while the octave harmonic is 16–20 dB louder in the checked windows. Retain the stored roots until a listening check establishes a correction.

The largest confirmed same-note offset was FluidR3’s Acoustic Grand Piano C8 at about +26 cents relative to its stored calibration. Consider adjusting that zone or other piano zones for a project that needs tighter tuning. This rollout leaves the existing catalog revisions intact.
