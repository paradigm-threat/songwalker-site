# Songwalker example listening guide

These examples explore rhythm, instruments, and effects on the same Songwalker
timeline. Switch editions without changing the song source. A catalog-enabled
build also includes the sample-based and Modern Essentials arrangements.

| Example | Sound to listen for |
| --- | --- |
| First Groove | The same nested bass and drum functions accompany a soft sine lead that changes to a short additive reply. |
| Synth Waves | Hear the repeated major-chord function transpose to chosen roots. The brighter lead gives way to a shorter pluck. |
| Night Shift | Hear the same bass line dry, with kick-driven ducking, then with the kick moved to syncopated beats. |
| Signal Paths | Two leads share an echo return while a separate send adds compressed bass underneath the dry sound. |
| Slow Echo | A dry note holds while the next note enters a new effects chain. Short attacks leave room for the final repeats. |
| Synth Audition Bank | Hear isolated patches, a matched compressor comparison, a mono glide lead, and a layered low-end groove. |
| Chiptune March | A short octave response changes the lead color, above a sampled backbeat and a closing tom fill. |
| Rock Beat | Straight kicks and snares run through the whole piece. The hats change to ride and compression comes in on the power chords. |
| Jazz Café | Electric piano, acoustic bass, ride, and quiet snare accents. The second pass gives the keys a little room. |
| Funk Slap | Clavinet and sampled bass answer a filtered octave synth over accented hats. |
| Latin Groove | Nylon guitar and flute leave space for a tuned clave response. |
| Piano Ballad | Listen for softer piano attacks and a quiet additive bell near the resolution. |
| Harp and Strings | The string bed rises under the harp, with a small separate room for the celeste. |
| Orchestral Sketch | Brass occupies its own space while the string expression and timpani accents rise. |
| Composite Demo | A sampler-and-oscillator patch gains a halo in the second half. A separate sine answers it. |
| Voice Greeting | Hear spoken delivery, held and retriggered bends, then a short two-timbre coda. |
| Talking Choir | Vowels change in the round. Listen for the low “ooh” under the higher lines and the voiced ending. |
| Evening Choir | The choir and low anchor overlap while quiet additive harmonics enter late. |
| Resonant Air, Soft and Brighter | Both keep a slow pad and automate filtered air. The soft version adds a triangle undertone and the brighter version adds a sine undertone. |
| Ambient Drift | A restrained expression curve moves the pad under a lightly reverberant choir. |
| 432 Hz Meditation | A steady drone shifts to a soft overtone, with gradual changes to the bowl texture. |
| Modern Groove | The same groove carries a transposed pluck reply in the second section. |
| Additive Keys | A clean organ and bell opening leads to a retimed bell with its own echo. |
| Tidal Sleep | A steady low pad supports a quieter choir voicing with a soft room and slow expression in the second half. |

## Named audio routing

Inside a track, `track.send = "kick";` copies its sounding signal to a
named bus as well as the normal mix. A compressor on another track can use
`Compressor({ sidechain: "kick", threshold: -25, ratio: 6 })` to follow that
signal. The tap includes the note's level and filter and precedes the
ordered track effects. Use an empty send name to stop routing subsequent
notes. A disabled instrument supplies silence to the bus.

Declare a return at the song's start with
`song.return = { bus: "space", gain: 0.3, effects: [echo] };`.
Multiple tracks can send to the same bus. The processed return joins the
master mix alongside the dry tracks. Set the delay to fully wet for a shared
echo, or send to a compressor with a low return gain for parallel dynamics.
Returns end at the mix, so they cannot feed their own input. Bus names must
be defined by a send. Song archives retain these settings in the
editable song source. Playback packages with signal buses use score v3.
