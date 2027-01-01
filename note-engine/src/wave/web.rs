use super::{analyze, draft_events, reference_plan, DraftOptions, Event};
use std::io::{self, Read, Seek, SeekFrom};
use symphonia::core::io::MediaSource;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = globalThis, catch, js_name = songWalkerWaveRead)]
    fn read_file(offset: f64, length: usize) -> Result<Vec<u8>, JsValue>;
    #[wasm_bindgen(js_namespace = globalThis, js_name = songWalkerWaveProgress)]
    fn progress(stage: &str, seconds: f64);
}

struct BrowserFile {
    at: u64,
    size: u64,
}

impl Read for BrowserFile {
    fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
        let length = (self.size.saturating_sub(self.at) as usize)
            .min(output.len())
            .min(64 * 1024);
        if length == 0 {
            return Ok(0);
        }
        let input = read_file(self.at as f64, length)
            .map_err(|_| io::Error::other("Cannot read the local recording."))?;
        if input.len() != length {
            return Err(io::Error::other("The local recording changed."));
        }
        output[..length].copy_from_slice(&input);
        self.at += length as u64;
        Ok(length)
    }
}

impl Seek for BrowserFile {
    fn seek(&mut self, seek: SeekFrom) -> io::Result<u64> {
        self.at = match seek {
            SeekFrom::Start(at) => Some(at),
            SeekFrom::End(offset) => self.size.checked_add_signed(offset),
            SeekFrom::Current(offset) => self.at.checked_add_signed(offset),
        }
        .ok_or_else(|| io::Error::other("Invalid audio position."))?;
        Ok(self.at)
    }
}

impl MediaSource for BrowserFile {
    fn is_seekable(&self) -> bool {
        true
    }
    fn byte_len(&self) -> Option<u64> {
        Some(self.size)
    }
}

#[wasm_bindgen]
pub fn analyze_wave_file(size: f64) -> Result<String, String> {
    if !size.is_finite() || size <= 0. || size > u32::MAX as f64 {
        return Err("Choose a recording under 4 GiB.".into());
    }
    let report = analyze(
        Box::new(BrowserFile {
            at: 0,
            size: size as u64,
        }),
        |state| {
            progress(state.stage, state.seconds);
            true
        },
    )?;
    serde_json::to_string(&report).map_err(|err| err.to_string())
}

#[wasm_bindgen]
pub fn create_wave_draft(
    duration: f64,
    pitched: &str,
    percussion: &str,
    options: &str,
) -> Result<String, String> {
    let pitched: Vec<Event> = serde_json::from_str(pitched).map_err(|err| err.to_string())?;
    let percussion: Vec<f64> = serde_json::from_str(percussion).map_err(|err| err.to_string())?;
    let options: DraftOptions = serde_json::from_str(options).map_err(|err| err.to_string())?;
    draft_events(duration, &pitched, &percussion, options)
}

#[wasm_bindgen]
pub fn prepare_wave_reference(
    source: &str,
    codec: &str,
    digest: &str,
    rate: u32,
    beats: f64,
) -> Result<String, String> {
    serde_json::to_string(&reference_plan(source, codec, digest, rate, beats)?)
        .map_err(|error| error.to_string())
}
