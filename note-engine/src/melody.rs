use crate::{Analysis, Note, PitchFrame, RATE};

const HOP: usize = 220;
const WINDOW: usize = 1024;
const HALF_RATE: f32 = RATE as f32 / 2.0;
const MIN_LAG: usize = 5;
const MAX_LAG: usize = 400;
const MIN_FRAMES: usize = 5;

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
    // Low-pass neighboring samples before decimating. Pad analysis windows at the clip edges.
    let mono: Vec<_> = samples
        .chunks_exact(2)
        .map(|ab| (ab[0] + ab[1]) * 0.5)
        .collect();
    let mut contour = Vec::new();
    let mut frames = Vec::new();
    let mut attacks = Vec::new();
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
        });
        frames.push(estimate.map(|(hz, strength)| {
            let midi = 69.0 + 12.0 * (hz / 440.0).log2();
            (midi.round().clamp(0.0, 127.0) as u8, strength)
        }));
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
            });
        }
        start = end;
    }
    Analysis { notes, contour }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(hz: f32, frame: usize, amplitude: f32) -> f32 {
        (frame as f32 * hz / RATE as f32 * std::f32::consts::TAU).sin() * amplitude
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
}
