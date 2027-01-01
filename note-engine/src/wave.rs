//! Bounded local audio analysis used by the browser worker and native callers.
mod decode;
mod grid;
mod reference;
pub use decode::stream as scan_pcm;
pub use reference::{reference_plan, ReferencePlan};
#[cfg(target_arch = "wasm32")]
mod web;

use crate::{melody, Note, RATE};
use serde::{Deserialize, Serialize};
use symphonia::core::io::MediaSource;

const CORE: usize = RATE * 8;
const CONTEXT: usize = RATE;
const MAX_NOTES: usize = 120_000;
const MAX_SECONDS: usize = 4 * 60 * 60;

#[derive(Clone, Debug, Serialize)]
pub struct Section {
    pub start: f64,
    pub end: f64,
    pub texture: &'static str,
    pub pitch_confidence: u8,
    pub percussion_likelihood: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Event {
    pub start: f64,
    pub end: f64,
    pub midi: u8,
    pub strength: f32,
    pub pitch_hz: Option<f32>,
    pub cents: Option<f64>,
    pub bends: Vec<(f64, f64)>,
}

#[derive(Debug, Serialize)]
pub struct Report {
    pub version: u32,
    pub codec: String,
    pub source_rate: u32,
    pub source_frames: u64,
    pub duration: f64,
    pub texture: &'static str,
    pub source_count: &'static str,
    pub sections: Vec<Section>,
    pub grid: grid::Grid,
    pub pitched: Vec<Event>,
    pub percussion: Vec<f64>,
    pub warnings: Vec<&'static str>,
}

#[derive(Serialize)]
pub struct Progress {
    pub stage: &'static str,
    pub seconds: f64,
}

/// The callback returns false to cancel. Analysis retains at most ten seconds of
/// PCM plus bounded event and grid data, and does not write temporary media.
pub fn analyze(
    source: Box<dyn MediaSource>,
    mut progress: impl FnMut(Progress) -> bool,
) -> Result<Report, String> {
    check_progress(&mut progress, "decoding", 0.)?;
    let mut job = Job::default();
    let (codec, source_rate, source_frames) =
        decode::stream(source, |pcm, rate| job.push(pcm, rate, &mut progress))?;
    job.finish(&mut progress)?;
    let duration = source_frames as f64 / f64::from(source_rate);
    check_progress(&mut progress, "beat grid", duration)?;
    let grid = grid::estimate(&job.envelope);
    let texture = if job
        .sections
        .iter()
        .any(|section| section.texture == "polyphonic")
    {
        "polyphonic"
    } else if job
        .sections
        .iter()
        .any(|section| section.texture == "single_line")
    {
        "single_line"
    } else {
        "uncertain"
    };
    let percussion = grid::attacks(&job.envelope);
    let mut warnings =
        vec!["Source count and stem attribution are unresolved. Review the provisional parts."];
    if grid.bpm.is_none() {
        warnings.push("Beat timing is ambiguous. Enter a tempo before creating a project.");
    }
    Ok(Report {
        version: 1,
        codec,
        source_rate,
        source_frames,
        duration,
        texture,
        source_count: "uncertain",
        sections: job.sections,
        grid,
        pitched: job.events,
        percussion,
        warnings,
    })
}

fn check_progress(
    notify: &mut impl FnMut(Progress) -> bool,
    stage: &'static str,
    seconds: f64,
) -> Result<(), String> {
    if notify(Progress { stage, seconds }) {
        Ok(())
    } else {
        Err("Audio analysis cancelled.".into())
    }
}

#[derive(Default)]
struct Job {
    pcm: Vec<f32>,
    base: usize,
    core: usize,
    input: u64,
    produced: u64,
    bucket_sum: f32,
    bucket_count: u32,
    model: Option<basic_pitch::BasicPitch>,
    envelope: grid::Envelope,
    sections: Vec<Section>,
    events: Vec<Event>,
}

impl Job {
    fn push(
        &mut self,
        pcm: &[f32],
        rate: u32,
        notify: &mut impl FnMut(Progress) -> bool,
    ) -> Result<(), String> {
        // Identical absolute sample clock for all decoded packet sizes.
        for &sample in pcm {
            self.input += 1;
            if self.input > MAX_SECONDS as u64 * u64::from(rate) {
                return Err("Choose audio no longer than four hours.".into());
            }
            self.bucket_sum += sample;
            self.bucket_count += 1;
            let next = self.input * RATE as u64 / u64::from(rate);
            if next == self.produced {
                continue;
            }
            let averaged = self.bucket_sum / self.bucket_count as f32;
            self.bucket_sum = 0.;
            self.bucket_count = 0;
            while self.produced < next {
                self.produced += 1;
                self.pcm.push(averaged);
                self.envelope.push(averaged);
                if self.base + self.pcm.len() >= self.core + CORE + CONTEXT {
                    self.section(self.core + CORE, notify)?;
                }
            }
        }
        Ok(())
    }

    fn finish(&mut self, notify: &mut impl FnMut(Progress) -> bool) -> Result<(), String> {
        let end = self.base + self.pcm.len();
        while self.core < end {
            self.section((self.core + CORE).min(end), notify)?;
        }
        self.events.sort_by(|left, right| {
            left.start
                .total_cmp(&right.start)
                .then(left.midi.cmp(&right.midi))
        });
        Ok(())
    }

    fn section(
        &mut self,
        end: usize,
        notify: &mut impl FnMut(Progress) -> bool,
    ) -> Result<(), String> {
        let start = seconds(self.core);
        check_progress(notify, "analyzing notes", start)?;
        let available = (end + CONTEXT).min(self.base + self.pcm.len());
        let audio = &self.pcm[..available - self.base];
        let mono = melody::detect_instrument(audio);
        let offset = seconds(self.base);
        let span = seconds(end) - start;
        let tonal_time: f64 = mono
            .notes
            .iter()
            .map(|note| {
                ((note.end + offset).min(seconds(end)) - (note.start + offset).max(start)).max(0.)
            })
            .sum();
        let percussion_likelihood = ((1. - tonal_time / span.max(0.01))
            * self.envelope.transient_ratio(start, seconds(end)))
        .clamp(0., 1.);

        // A confident fundamental does not imply monophony. Inspect the
        // overlapping-note model before choosing the single-line contour.
        let model = match &self.model {
            Some(model) => model,
            None => self
                .model
                .insert(basic_pitch::BasicPitch::new().map_err(|e| e.to_string())?),
        };
        let poly = model.transcribe(audio).map_err(|error| error.to_string())?;
        let length = seconds(audio.len());
        let poly: Vec<_> = poly
            .notes
            .into_iter()
            .filter_map(|note| {
                let start = note.start_s.clamp(0., length);
                let end = note.end_s.clamp(0., length);
                (end - start >= 0.07).then_some(Note {
                    start,
                    end,
                    pitch: note.pitch,
                    strength: note.amplitude,
                    bend_start: None,
                })
            })
            .collect();
        let overlap = poly.iter().enumerate().any(|(index, a)| {
            poly[index + 1..].iter().any(|b| {
                a.pitch != b.pitch
                    && (a.pitch.abs_diff(b.pitch) % 12 != 0)
                    && a.end.min(b.end) - a.start.max(b.start) > 0.09
            })
        });
        let (texture, notes) = if overlap {
            ("polyphonic", &poly)
        } else if mono.confidence >= 30 {
            ("single_line", &mono.notes)
        } else {
            ("uncertain", &poly)
        };
        let last = available == end;
        for note in notes {
            let begin = note.start + offset;
            let release = (note.end + offset).min(seconds(available));
            if begin >= seconds(end)
                || release <= start
                || (begin < start && self.core != 0 && release <= start + 0.025)
            {
                continue;
            }
            // An overlapping observation updates one event, including long
            // sustained notes whose release falls well beyond the next seam.
            let mut event = Event {
                start: begin,
                end: release,
                midi: note.pitch,
                strength: note.strength,
                pitch_hz: None,
                cents: note.bend_start.map(|value| value * 100.),
                bends: Vec::new(),
            };
            if texture == "single_line" {
                // Keep bend observations at 20 Hz in the owned region.
                event.bends = mono
                    .contour
                    .iter()
                    .step_by(5)
                    .filter_map(|frame| {
                        let at = frame.at + offset;
                        (frame.hz > 0. && at >= start.max(begin) && at < release.min(seconds(end)))
                            .then(|| {
                                (
                                    at,
                                    1200. * (f64::from(frame.hz) / midi_hz(note.pitch)).log2(),
                                )
                            })
                    })
                    .collect();
                event.cents = event.bends.first().map(|&(_, cents)| cents).or(event.cents);
                event.pitch_hz = event
                    .cents
                    .map(|cents| (midi_hz(note.pitch) * (cents / 1200.).exp2()) as f32);
            }
            if let Some(prior) = self.events.iter_mut().rev().take(512).find(|prior| {
                prior.midi == event.midi
                    && begin < start
                    && prior.end > begin + 0.025
                    && prior.end > start - 0.03
            }) {
                prior.end = prior.end.max(event.end);
                prior.bends.extend(event.bends);
            } else if self.core == 0 || begin >= start || release > start + 0.1 || last {
                if self.events.len() >= MAX_NOTES {
                    return Err(
                        "Too many detected events. Analyze the recording in sections.".into(),
                    );
                }
                self.events.push(event);
            }
        }
        self.sections.push(Section {
            start,
            end: seconds(end),
            texture,
            pitch_confidence: mono.confidence,
            percussion_likelihood,
        });
        self.core = end;
        let keep = self.core.saturating_sub(CONTEXT).max(self.base);
        self.pcm.drain(..keep - self.base);
        self.base = keep;
        Ok(())
    }
}

fn seconds(samples: usize) -> f64 {
    samples as f64 / RATE as f64
}
fn midi_hz(midi: u8) -> f64 {
    440. * ((f64::from(midi) - 69.) / 12.).exp2()
}

#[derive(Deserialize)]
pub struct DraftOptions {
    pub bpm: f64,
    pub meter: u8,
    pub downbeat: f64,
    #[serde(default)]
    pub quantize: u8,
    pub pitched: bool,
    pub percussion: bool,
}

pub fn draft(report: &Report, options: DraftOptions) -> Result<String, String> {
    draft_events(
        report.duration,
        &report.pitched,
        &report.percussion,
        options,
    )
}

fn draft_events(
    duration: f64,
    pitched: &[Event],
    percussion: &[f64],
    options: DraftOptions,
) -> Result<String, String> {
    use std::fmt::Write;
    if !options.bpm.is_finite()
        || !(20. ..=320.).contains(&options.bpm)
        || !options.downbeat.is_finite()
        || !(0. ..=duration).contains(&options.downbeat)
        || !(1..=16).contains(&options.meter)
        || !matches!(options.quantize, 0 | 1 | 2 | 4 | 8 | 16)
    {
        return Err("Enter a tempo from 20 to 320 BPM, a meter from 1 to 16 and a downbeat inside the recording.".into());
    }
    let beat = |seconds: f64| ((seconds * options.bpm / 60.).max(0.) * 1e6).round() / 1e6;
    let anchor = options.downbeat * options.bpm / 60.;
    let quantized = |start: f64, length: f64| {
        if options.quantize == 0 {
            return start;
        }
        let steps = f64::from(options.quantize);
        let position = (((start - anchor) * steps).round() / steps + anchor)
            .clamp(0., (beat(duration) - length).max(0.));
        (position * 1e6).round() / 1e6
    };
    let mut source = format!("// Wave-to-score draft\n// First downbeat: {:.6} s. Meter: {}/4.\n// Detected tracks are muted and unassigned.\nsong.beatsPerMinute = {};\n",
        options.downbeat, options.meter, options.bpm);
    if options.pitched && !pitched.is_empty() {
        source.push_str("PitchedDraft();\n");
    }
    if options.percussion && !percussion.is_empty() {
        source.push_str("PercussionDraft();\n");
    }
    writeln!(source, "{:.6}", beat(duration)).unwrap();
    if options.pitched && !pitched.is_empty() {
        source.push_str("\n// Assign an instrument and raise track.gain to hear this part.\ntrack PitchedDraft() {\n    track.gain = 0;\n");
        let mut notes: Vec<_> = pitched
            .iter()
            .map(|note| {
                let original = beat(note.start);
                let gate = (beat(note.end) - original).max(0.000001);
                (quantized(original, gate), gate, note.midi)
            })
            .collect();
        notes.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.2.cmp(&b.2)));
        let mut cursor = 0.;
        for (start, gate, midi) in notes {
            if start > cursor {
                writeln!(source, "    {:.6}", start - cursor).unwrap();
                cursor = start;
            }
            writeln!(source, "    {}@{:.6}", note_name(midi), gate).unwrap();
        }
        source.push_str("}\n");
    }
    if options.percussion && !percussion.is_empty() {
        source.push_str("\n// C2 marks an unclassified hit. Assign a kit before unmuting.\ntrack PercussionDraft() {\n    track.gain = 0;\n");
        let mut cursor = 0.;
        for &hit in percussion {
            let start = quantized(beat(hit), 0.1);
            if start > cursor {
                writeln!(source, "    {:.6}", start - cursor).unwrap();
                cursor = start;
            }
            source.push_str("    C2@0.1\n");
        }
        source.push_str("}\n");
    }
    if source.len() > 256 * 1024 {
        return Err(
            "The editable score exceeds 256 KiB. Omit a part or analyze a shorter section.".into(),
        );
    }
    Ok(source)
}

fn note_name(midi: u8) -> String {
    let names = [
        "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
    ];
    // The imported analyzer produces musical pitches in the score's range.
    format!(
        "{}{}",
        names[usize::from(midi) % 12],
        i16::from(midi / 12) - 1
    )
}
