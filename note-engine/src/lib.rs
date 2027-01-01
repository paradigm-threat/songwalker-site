use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[cfg(feature = "transcription")]
mod melody;
#[cfg(feature = "wave-import")]
pub mod wave;
mod phrase;

const RATE: usize = 22_050;
const MAX_SAMPLES: usize = RATE * 30;

#[cfg(feature = "transcription")]
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Note {
    start: f64,
    end: f64,
    pitch: u8,
    strength: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    bend_start: Option<f64>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
struct PitchFrame {
    at: f64,
    hz: f32,
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "referenceHz")]
    reference_hz: Option<f32>,
}

#[cfg(feature = "transcription")]
#[derive(Serialize)]
struct Analysis {
    confidence: u8,
    notes: Vec<Note>,
    contour: Vec<PitchFrame>,
    review: Vec<BendReview>,
}

#[cfg(feature = "transcription")]
#[derive(Serialize)]
struct BendReview {
    start: f64,
    end: f64,
}

fn check_audio(samples: &[f32]) -> Result<(), String> {
    if samples.is_empty() || samples.len() > MAX_SAMPLES || samples.iter().any(|x| !x.is_finite()) {
        return Err("Choose a valid audio passage up to 30 seconds.".into());
    }
    Ok(())
}

#[cfg(feature = "transcription")]
fn detect(samples: &[f32], chords: bool) -> Result<Analysis, String> {
    check_audio(samples)?;
    if !chords {
        return Ok(melody::detect(samples));
    }
    let transcription = basic_pitch::BasicPitch::new()
        .and_then(|model| model.transcribe(samples))
        .map_err(|err| err.to_string())?;
    let length = samples.len() as f64 / RATE as f64;
    let notes = transcription
        .notes
        .into_iter()
        .filter_map(|note| {
            let start = note.start_s.clamp(0.0, length);
            let end = note.end_s.clamp(0.0, length);
            (end > start).then_some(Note {
                start,
                end,
                pitch: note.pitch,
                strength: note.amplitude,
                bend_start: None,
            })
        })
        .collect();
    Ok(Analysis {
        confidence: 0,
        notes,
        contour: Vec::new(),
        review: Vec::new(),
    })
}

#[cfg(feature = "transcription")]
#[wasm_bindgen]
pub fn detect_notes(samples: &[f32], chords: bool) -> Result<String, String> {
    serde_json::to_string(&detect(samples, chords)?).map_err(|err| err.to_string())
}

#[cfg(feature = "transcription")]
#[wasm_bindgen]
pub fn detect_instrument(samples: &[f32]) -> Result<String, String> {
    check_audio(samples)?;
    serde_json::to_string(&melody::detect_instrument(samples)).map_err(|error| error.to_string())
}

#[wasm_bindgen]
pub struct Phrase {
    engine: phrase::Engine,
}

#[wasm_bindgen]
impl Phrase {
    pub fn create(samples: Vec<f32>, contour: Vec<f32>, settings: Vec<f32>) -> Option<Phrase> {
        Self::from_frames(samples, contour, settings, 2)
    }

    pub fn create_with_reference(samples: Vec<f32>, contour: Vec<f32>, settings: Vec<f32>) -> Option<Phrase> {
        Self::from_frames(samples, contour, settings, 3)
    }

    fn from_frames(samples: Vec<f32>, contour: Vec<f32>, settings: Vec<f32>, stride: usize) -> Option<Phrase> {
        check_audio(&samples).ok()?;
        if contour.len() % stride != 0 { return None; }
        let [polyphony, slide_ms, restart, looping, correction, expression, tuning, unvoiced_gain, speed, attack_ms, release_ms, velocity_response, extra @ ..] =
            settings.as_slice()
        else {
            return None;
        };
        let (tuning_fields, retune_ms, unpitched_root) = match extra {
            [_, _, retune, root] => (&extra[..2], Some(*retune), (*root >= 0.0).then_some(*root as u8)),
            fields => (fields, None, None),
        };
        let (auto_tune, pitch_offset_cents) = match tuning_fields {
            [] | [0.0, _] => (phrase::AutoTune::Legacy, 0.0),
            [1.0, _] => (phrase::AutoTune::Off, 0.0),
            [2.0, offset] => (phrase::AutoTune::HalfStep, *offset),
            [3.0, offset] => (phrase::AutoTune::QuarterStep, *offset),
            _ => return None,
        };
        let contour = contour
            .chunks_exact(stride)
            .map(|pair| PitchFrame {
                at: f64::from(pair[0]),
                hz: pair[1],
                reference_hz: pair.get(2).copied().filter(|hz| *hz > 0.0),
            })
            .collect();
        let config = phrase::Config {
            polyphony: *polyphony as usize,
            slide_ms: *slide_ms,
            restart_on_note: *restart != 0.0,
            loop_source: *looping != 0.0,
            auto_tune,
            pitch_offset_cents,
            retune_ms,
            unpitched_root,
            correction: *correction,
            expression: *expression,
            tuning: *tuning,
            unvoiced_gain: *unvoiced_gain,
            speed: *speed,
            attack_ms: *attack_ms,
            release_ms: *release_ms,
            velocity_response: *velocity_response,
        };
        Some(Self {
            engine: phrase::Engine::new(samples, contour, config).ok()?,
        })
    }

    pub fn note_on(&mut self, pitch: u8, velocity: f32) {
        self.engine.note_on(pitch, velocity);
    }

    pub fn slide_next(&mut self, milliseconds: f32) {
        self.engine.slide_next(milliseconds);
    }

    pub fn set_source_time(&mut self, seconds: f64) {
        self.engine.set_source_time(seconds);
    }

    pub fn note_off(&mut self, pitch: u8) {
        self.engine.note_off(pitch);
    }

    pub fn reset(&mut self) {
        self.engine.reset();
    }

    pub fn render(&mut self, output: &mut [f32]) {
        self.engine.render(output);
    }
}
