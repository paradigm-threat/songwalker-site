use crate::{BendReview, Analysis, Note, PitchFrame, RATE};

const HOP: usize = 220;
const WINDOW: usize = 1024;
const HALF_RATE: f32 = RATE as f32 / 2.0;
const MIN_LAG: usize = 5;
const MAX_LAG: usize = 400;
const MIN_FRAMES: usize = 5;
const PLATEAU_FRAMES: usize = 7;

fn pitch(window: &[f32]) -> Option<(f32, f32)> {
    let rms = (window.iter().map(|x| x * x).sum::<f32>() / window.len() as f32).sqrt();
    if rms < 0.006 {
        return None;
    }
    let mut curve = [1.0; MAX_LAG + 1];
    let mut cumulative = 0.0;
    for lag in 1..=MAX_LAG {
        let delta = window[..WINDOW - MAX_LAG]
            .iter()
            .zip(&window[lag..])
            .map(|(a, b)| (a - b).powi(2))
            .sum::<f32>();
        cumulative += delta;
        if cumulative > f32::EPSILON {
            curve[lag] = delta * lag as f32 / cumulative;
        }
    }
    let mut lag = (MIN_LAG..MAX_LAG).find(|&i| curve[i] < 0.18)?;
    while lag < MAX_LAG && curve[lag + 1] < curve[lag] {
        lag += 1;
    }
    if lag == MAX_LAG {
        return None;
    }
    let [a, b, c] = [curve[lag - 1], curve[lag], curve[lag + 1]];
    let denominator = 2.0 * (a - 2.0 * b + c);
    let fraction = if denominator.abs() > 1e-6 {
        (a - c) / denominator
    } else {
        0.0
    };
    Some((
        HALF_RATE / (lag as f32 + fraction.clamp(-0.5, 0.5)),
        1.0 - b,
    ))
}

pub(crate) fn detect(samples: &[f32]) -> Analysis {
    analyze(samples, false)
}

pub(crate) fn detect_instrument(samples: &[f32]) -> Analysis {
    analyze(samples, true)
}

fn analyze(samples: &[f32], instrument: bool) -> Analysis {
    // Low-pass neighboring samples before decimating. Pad analysis windows at the clip edges.
    let mono: Vec<_> = samples
        .chunks_exact(2)
        .map(|ab| (ab[0] + ab[1]) * 0.5)
        .collect();
    let mut contour = Vec::new();
    let mut frames = Vec::new();
    let mut attacks = Vec::new();
    let mut audible_frames = 0;
    let mut previous_level = 0.0_f32;
    let mut last_attack = 0;
    let mut window = [0.0; WINDOW];
    for frame in (0..samples.len()).step_by(HOP) {
        let head = frame as isize / 2 - WINDOW as isize / 2;
        for (i, x) in window.iter_mut().enumerate() {
            *x = mono
                .get((head + i as isize) as usize)
                .copied()
                .unwrap_or(0.0);
        }
        let block = &samples[frame..(frame + HOP).min(samples.len())];
        let level = (block.iter().map(|x| x * x).sum::<f32>() / block.len() as f32).sqrt();
        audible_frames += usize::from(level > 0.009);
        let index = attacks.len();
        let attack = index.saturating_sub(last_attack) >= MIN_FRAMES
            && level > 0.025
            && level > previous_level * 2.6
            && level - previous_level > 0.018;
        if attack {
            last_attack = index;
        }
        attacks.push(attack);
        previous_level = level;
        let estimate = pitch(&window);
        let at = frame as f64 / RATE as f64;
        contour.push(PitchFrame {
            at,
            hz: estimate.map_or(0.0, |value| value.0),
            reference_hz: None,
        });
        frames.push(estimate.map(|(hz, strength)| {
            let midi = 69.0 + 12.0 * (hz / 440.0).log2();
            (midi.round().clamp(0.0, 127.0) as u8, strength)
        }));
    }
    if instrument {
        let mut result = instrument_notes(contour, &frames, &attacks, samples.len() as f64 / RATE as f64);
        result.confidence = note_confidence(&result.notes, audible_frames);
        return result;
    }
    // Suppress one-frame changes without bridging actual rests.
    for index in 1..frames.len().saturating_sub(1) {
        if let (Some(left), Some(current), Some(right)) =
            (frames[index - 1], frames[index], frames[index + 1])
        {
            if left.0 == right.0 && current.0 != left.0 {
                frames[index] = Some((left.0, current.1));
            }
        }
    }
    let mut notes = Vec::new();
    let duration = samples.len() as f64 / RATE as f64;
    let mut start = 0;
    while start < frames.len() {
        let Some((key, _)) = frames[start] else {
            start += 1;
            continue;
        };
        let mut end = start;
        let mut strength = 0.0;
        while let Some(Some((pitch, score))) = frames.get(end) {
            if *pitch != key || (end > start && attacks[end]) {
                break;
            }
            strength += *score;
            end += 1;
        }
        if end - start >= MIN_FRAMES {
            notes.push(Note {
                start: contour[start].at,
                end: (end as f64 * HOP as f64 / RATE as f64).min(duration),
                pitch: key,
                strength: strength / (end - start) as f32,
                bend_start: None,
            });
        }
        start = end;
    }
    let confidence = note_confidence(&notes, audible_frames);
    Analysis { notes, contour, review: Vec::new(), confidence }
}

fn note_confidence(notes: &[Note], audible_frames: usize) -> u8 {
    if audible_frames == 0 {
        return 0;
    }
    // Weight sustained, periodic notes by duration. Short speech-like guesses
    // provide less evidence, and unpitched audible regions lower the score.
    let covered: f64 = notes.iter().map(|note| {
        let seconds = note.end - note.start;
        let stability = (seconds / 0.18).clamp(0.0, 1.0);
        seconds * stability * f64::from(note.strength)
    }).sum();
    let audible_seconds = audible_frames as f64 * HOP as f64 / RATE as f64;
    (100.0 * (covered / audible_seconds).clamp(0.0, 1.0)).round() as u8
}

#[derive(Clone, Copy)]
struct Plateau { start: usize, end: usize, key: u8 }

fn stable_pitch(midi: &[f32]) -> Option<u8> {
    let mean = midi.iter().sum::<f32>() / midi.len() as f32;
    let span = midi.iter().copied().fold(f32::NEG_INFINITY, f32::max)
        - midi.iter().copied().fold(f32::INFINITY, f32::min);
    (span < 0.18 && (mean - mean.round()).abs() < 0.45)
        .then(|| mean.round().clamp(0.0, 127.0) as u8)
}

fn instrument_notes(mut contour: Vec<PitchFrame>, frames: &[Option<(u8, f32)>], attacks: &[bool], duration: f64) -> Analysis {
    let midi = contour.iter().map(|p| 69.0 + 12.0 * (p.hz / 440.0).log2()).collect::<Vec<_>>();
    let frame_time = HOP as f64 / RATE as f64;
    let time = |frame: usize| (frame as f64 * frame_time).min(duration);
    let mut notes: Vec<Note> = Vec::new();
    let mut review = Vec::new();
    let mut start = 0;
    while start < frames.len() {
        if frames[start].is_none() { start += 1; continue; }
        let mut end = start + 1;
        while end < frames.len() && frames[end].is_some() && !attacks[end] { end += 1; }
        let mut plateaus: Vec<Plateau> = Vec::new();
        for index in start..end.saturating_sub(PLATEAU_FRAMES - 1) {
            let Some(key) = stable_pitch(&midi[index..index + PLATEAU_FRAMES]) else { continue; };
            if let Some(previous) = plateaus.last_mut().filter(|p| p.key == key && index <= p.end) {
                previous.end = index + PLATEAU_FRAMES;
            } else {
                plateaus.push(Plateau { start: index, end: index + PLATEAU_FRAMES, key });
            }
        }
        if end - start >= MIN_FRAMES {
            let first = plateaus.first().map_or(frames[start].unwrap().0, |p| p.key);
            let strength = frames[start..end].iter().flatten().map(|(_, volume)| volume).sum::<f32>() / (end - start) as f32;
            let mut note = Note { start: time(start), end: time(end), pitch: first, strength, bend_start: None };
            let unresolved = |from: usize, to: usize, key: u8, contour: &mut [PitchFrame], review: &mut Vec<BendReview>| {
                if to > from && midi[from..to].iter().any(|pitch| (pitch - f32::from(key)).abs() > 0.9) {
                    let reference = 440.0 * 2.0_f32.powf((f32::from(key) - 69.0) / 12.0);
                    contour[from..to].iter_mut().for_each(|point| point.reference_hz = Some(reference));
                    review.push(BendReview { start: time(from), end: time(to) });
                }
            };
            if let Some(plateau) = plateaus.first() {
                unresolved(start, plateau.start, first, &mut contour, &mut review);
            } else {
                unresolved(start, end, first, &mut contour, &mut review);
            }
            for pair in plateaus.windows(2) {
                let [from, to] = [pair[0], pair[1]];
                let gap = to.start.saturating_sub(from.end);
                let direction = (f32::from(to.key) - f32::from(from.key)).signum();
                let path = &midi[from.end.saturating_sub(1)..to.start.max(from.end.saturating_sub(1)) + 1];
                let continuous = from.key != to.key && (3..=49).contains(&gap) &&
                    path.windows(2).all(|p| {
                        let step = (p[1] - p[0]) * direction;
                        (-0.35..=1.05).contains(&step)
                    });
                if continuous {
                    let outgoing_end = to.start;
                    note.end = time(outgoing_end);
                    notes.push(note);
                    note = Note { start: time(from.end), end: time(end), pitch: to.key, strength, bend_start: Some(time(from.end)) };
                    for frame in &mut contour[from.end..to.start] {
                        frame.reference_hz = Some(frame.hz);
                    }
                } else if from.key != to.key && gap <= 2 {
                    // A jump between adjacent stable pitches is a note change, even without an RMS attack.
                    note.end = time(to.start);
                    notes.push(note);
                    note = Note { start: time(to.start), end: time(end), pitch: to.key, strength, bend_start: None };
                } else {
                    let review_end = to.start + usize::from(to.start < end);
                    unresolved(from.end.min(to.start), review_end, note.pitch, &mut contour, &mut review);
                    if note.pitch != to.key {
                        note.end = time(to.start);
                        notes.push(note);
                        note = Note { start: time(to.start), end: time(end), pitch: to.key, strength, bend_start: None };
                    }
                }
            }
            if let Some(last) = plateaus.last() {
                unresolved(last.end, end, note.pitch, &mut contour, &mut review);
            }
            if note.end > note.start { notes.push(note); }
        }
        start = end;
    }
    Analysis { notes, contour, review, confidence: 0 }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(hz: f32, frame: usize, amplitude: f32) -> f32 {
        (frame as f32 * hz / RATE as f32 * std::f32::consts::TAU).sin() * amplitude
    }

    #[test]
    fn confidence_distinguishes_periodic_notes_from_noise() {
        let pitched: Vec<_> = (0..RATE).map(|frame| {
            let hz = if frame < RATE / 2 { 440.0 } else { 523.25 };
            note(hz, frame, 0.35)
        }).collect();
        let mut random = 173_u32;
        let noise: Vec<_> = (0..RATE).map(|_| {
            random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            0.5 * (random as f32 / u32::MAX as f32 - 0.5)
        }).collect();
        assert!(detect_instrument(&pitched).confidence >= 65);
        assert!(detect_instrument(&noise).confidence < 65);
    }

    #[test]
    fn detects_low_bass_and_keeps_rests() {
        let samples = (0..RATE * 2)
            .map(|frame| {
                if frame < RATE * 3 / 4 {
                    note(41.203, frame, 0.5)
                } else if frame >= RATE {
                    note(110.0, frame, 0.5)
                } else {
                    0.0
                }
            })
            .collect::<Vec<_>>();
        let report = detect(&samples);
        assert_eq!(
            report
                .notes
                .iter()
                .map(|note| note.pitch)
                .collect::<Vec<_>>(),
            [28, 45]
        );
        assert!(report.notes[0].end < report.notes[1].start - 0.1);
    }

    #[test]
    fn repeated_attack_can_split_a_held_pitch() {
        let samples = (0..RATE)
            .map(|frame| note(440.0, frame, if frame < RATE / 2 { 0.08 } else { 0.4 }))
            .collect::<Vec<_>>();
        let report = detect(&samples);
        assert_eq!(
            report
                .notes
                .iter()
                .map(|note| note.pitch)
                .collect::<Vec<_>>(),
            [69, 69]
        );
        assert!((report.notes[1].start - 0.5).abs() <= 0.03);
    }
    fn articulated_audio(seconds: f64, pitch: impl Fn(f64) -> f32) -> Vec<f32> {
        let mut phase = 0.0;
        (0..(seconds * RATE as f64) as usize).map(|frame| {
            let midi = pitch(frame as f64 / RATE as f64);
            phase += std::f32::consts::TAU * 440.0 * 2.0_f32.powf((midi - 69.0) / 12.0) / RATE as f32;
            0.35 * phase.sin()
        }).collect()
    }

    #[test]
    fn directed_bends_become_one_overlapping_pair_in_each_direction() {
        for (from, to) in [(69.0, 74.0), (74.0, 69.0)] {
            let samples = articulated_audio(1.35, |time| from + (to - from) * ((time - 0.45) / 0.26).clamp(0.0, 1.0) as f32);
            let report = detect_instrument(&samples);
            assert_eq!(report.notes.iter().map(|note| note.pitch).collect::<Vec<_>>(), vec![from as u8, to as u8]);
            let (first, landing) = (&report.notes[0], &report.notes[1]);
            assert_eq!(landing.bend_start, Some(landing.start));
            assert!((0.13..0.36).contains(&(first.end - landing.start)));
            assert!(report.review.is_empty());
            assert!(report.contour.iter().filter(|point| point.at > landing.start && point.at < first.end)
                .all(|point| point.reference_hz == Some(point.hz)));
        }
    }

    #[test]
    fn unfinished_bend_keeps_contour_and_review() {
        let samples = articulated_audio(1.05, |time| 69.0 + 6.0 * ((time - 0.4) / 0.75).max(0.0) as f32);
        let report = detect_instrument(&samples);
        assert_eq!(report.notes.len(), 1);
        assert_eq!(report.notes[0].pitch, 69);
        assert_eq!(report.review.len(), 1);
        assert!(report.contour.iter().any(|point| point.hz > 500.0 && point.reference_hz == Some(440.0)));
    }

    #[test]
    fn vibrato_does_not_create_a_bend_or_chromatic_note_steps() {
        let samples = articulated_audio(1.1, |time| 69.0 + 0.55 * (time as f32 * 5.0 * std::f32::consts::TAU).sin());
        let report = detect_instrument(&samples);
        assert_eq!(report.notes.len(), 1);
        assert_eq!(report.notes[0].pitch, 69);
        assert!(report.review.is_empty());
    }

}
