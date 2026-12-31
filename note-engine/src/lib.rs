use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[cfg(feature = "transcription")]
mod melody;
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
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
struct PitchFrame {
    at: f64,
    hz: f32,
}

#[cfg(feature = "transcription")]
#[derive(Serialize)]
struct Analysis {
    notes: Vec<Note>,
    contour: Vec<PitchFrame>,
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
            })
        })
        .collect();
    Ok(Analysis {
        notes,
        contour: Vec::new(),
    })
}

#[cfg(feature = "transcription")]
#[wasm_bindgen]
pub fn detect_notes(samples: &[f32], chords: bool) -> Result<String, String> {
    serde_json::to_string(&detect(samples, chords)?).map_err(|err| err.to_string())
}

#[wasm_bindgen]
pub struct Phrase {
    engine: phrase::Engine,
}

#[wasm_bindgen]
impl Phrase {
    pub fn create(samples: Vec<f32>, contour: Vec<f32>, settings: Vec<f32>) -> Option<Phrase> {
        check_audio(&samples).ok()?;
        let [polyphony, slide_ms, restart, looping, correction, expression, tuning, unvoiced_gain, speed, attack_ms, release_ms, velocity_response] =
            settings.as_slice()
        else {
            return None;
        };
        let contour = contour
            .chunks_exact(2)
            .map(|pair| PitchFrame {
                at: f64::from(pair[0]),
                hz: pair[1],
            })
            .collect();
        let config = phrase::Config {
            polyphony: *polyphony as usize,
            slide_ms: *slide_ms,
            restart_on_note: *restart != 0.0,
            loop_source: *looping != 0.0,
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
