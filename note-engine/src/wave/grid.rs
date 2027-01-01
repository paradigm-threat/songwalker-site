use crate::RATE;
use serde::Serialize;

const FRAMES_PER_SECOND: usize = 50;
const HOP: usize = RATE / FRAMES_PER_SECOND;
const STEP: f64 = HOP as f64 / RATE as f64;

#[derive(Default)]
pub(super) struct Envelope {
    levels: Vec<f32>,
    sum: f32,
    difference_sum: f32,
    previous: f32,
    high_band: Vec<f32>,
    count: usize,
}

impl Envelope {
    pub(super) fn push(&mut self, sample: f32) {
        self.sum += sample * sample;
        self.difference_sum += (sample - self.previous).powi(2);
        self.previous = sample;
        self.count += 1;
        if self.count == HOP {
            self.levels.push((self.sum / HOP as f32).sqrt());
            self.high_band
                .push((self.difference_sum / HOP as f32).sqrt());
            self.sum = 0.;
            self.difference_sum = 0.;
            self.count = 0;
        }
    }

    pub(super) fn transient_ratio(&self, start: f64, end: f64) -> f64 {
        let from = ((start / STEP) as usize).min(self.levels.len());
        let to = ((end / STEP) as usize).min(self.levels.len());
        let hits = percussive_frames(&self.high_band[from..to], &self.levels[from..to]);
        (hits.len() as f64 / (end - start).max(0.1) / 1.4).clamp(0., 1.)
    }
}

#[derive(Debug, Serialize)]
pub struct Grid {
    pub bpm: Option<f64>,
    pub confidence: f64,
    pub first_beat: Option<f64>,
    pub beats: Vec<f64>,
    pub meter: Option<u8>,
    pub downbeats: Vec<f64>,
    pub local_tempo: Vec<TempoSegment>,
}

#[derive(Debug, Serialize)]
pub struct TempoSegment {
    pub start: f64,
    pub end: f64,
    pub bpm: f64,
}

pub(super) fn estimate(envelope: &Envelope) -> Grid {
    let peaks = peaks(&envelope.levels);
    let mut result = Grid {
        bpm: None,
        confidence: 0.,
        first_beat: None,
        beats: Vec::new(),
        meter: None,
        downbeats: Vec::new(),
        local_tempo: Vec::new(),
    };
    if peaks.len() < 4 {
        return result;
    }
    let mut histogram = [0u32; 101];
    for pair in peaks.windows(2) {
        let gap = pair[1] - pair[0];
        if (12..=100).contains(&gap) {
            histogram[gap] += 1;
        }
    }
    let Some((period, votes)) = (12..=100)
        .map(|lag| {
            (
                lag,
                histogram[lag - 1] + histogram[lag] + histogram.get(lag + 1).copied().unwrap_or(0),
            )
        })
        .max_by_key(|&(lag, count)| (count, histogram[lag]))
    else {
        return result;
    };
    result.confidence = f64::from(votes) / (peaks.len() - 1) as f64;
    if result.confidence < 0.40 {
        return result;
    }
    let mut beats: Vec<f64> = vec![peaks[0] as f64 * STEP];
    let mut intervals = 0.;
    let mut steps = 0.;
    let mut previous = peaks[0];
    for &peak in &peaks[1..] {
        let gap = peak - previous;
        if gap * 2 < period {
            continue;
        }
        let steps_here = ((gap as f64 / period as f64).round() as usize).max(1);
        if gap.abs_diff(steps_here * period) <= 3 && steps_here <= 8 {
            intervals += gap as f64;
            steps += steps_here as f64;
            for n in 1..=steps_here {
                beats.push((previous as f64 + gap as f64 * n as f64 / steps_here as f64) * STEP);
            }
        } else {
            beats.push(peak as f64 * STEP);
        }
        previous = peak;
    }
    if steps > 0. {
        result.bpm = Some(60. / (intervals / steps * STEP));
        result.first_beat = beats.first().copied();
        result.local_tempo = local_tempo(&beats);
        result.beats = beats;
    }
    result
}

pub(super) fn attacks(envelope: &Envelope) -> Vec<f64> {
    percussive_frames(&envelope.high_band, &envelope.levels)
        .into_iter()
        .map(|frame| frame as f64 * STEP)
        .collect()
}

fn percussive_frames(high: &[f32], full: &[f32]) -> Vec<usize> {
    peaks(high)
        .into_iter()
        .filter(|&at| high[at] > full[at] * 0.26 && high[at] > 0.03)
        .collect()
}

fn local_tempo(beats: &[f64]) -> Vec<TempoSegment> {
    let intervals: Vec<_> = beats.windows(2).map(|pair| pair[1] - pair[0]).collect();
    let mut result = Vec::new();
    let mut first = 0;
    while first + 2 < intervals.len() {
        let reference = intervals[first];
        if !(0.19..=2.).contains(&reference) {
            first += 1;
            continue;
        }
        let last = intervals[first..]
            .iter()
            .position(|interval| (interval - reference).abs() > 0.048)
            .map_or(intervals.len(), |position| first + position);
        if last >= first + 3 {
            let mean = (beats[last] - beats[first]) / (last - first) as f64;
            result.push(TempoSegment {
                start: beats[first],
                end: beats[last],
                bpm: 60. / mean,
            });
        }
        first = last.max(first + 1);
    }
    result
}

fn peaks(levels: &[f32]) -> Vec<usize> {
    let mut found = Vec::new();
    for index in 0..levels.len() {
        let level = levels[index];
        let previous = index.checked_sub(1).map_or(0., |prior| levels[prior]);
        let rise = level - previous;
        let spaced = found.last().is_none_or(|&prior| index - prior >= 5);
        if level >= 0.016 && rise > 0.014 && rise > previous * 0.30 && spaced {
            found.push(index);
        }
    }
    found
}
