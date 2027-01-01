use serde::Serialize;
use serde_json::json;
use sha2::{Digest, Sha256};

const INDEX: &str = "project-samples/index.json";
const PRESET: &str = "project-samples/source-audio.json";

#[derive(Serialize)]
pub struct Asset {
    pub path: &'static str,
    pub contents: String,
}

#[derive(Serialize)]
pub struct ReferencePlan {
    pub source: String,
    pub audio_path: String,
    pub assets: Vec<Asset>,
}

/// Build the identical project source and pinned preset on native and web.
/// The archive writer appends the original file at audio_path unchanged.
pub fn reference_plan(
    source: &str,
    codec: &str,
    digest: &str,
    rate: u32,
    beats: f64,
) -> Result<ReferencePlan, String> {
    if !matches!(codec, "wav" | "mp3" | "flac")
        || !(8_000..=192_000).contains(&rate)
        || digest.len() != 64
        || !digest.bytes().all(|byte| byte.is_ascii_hexdigit())
        || !beats.is_finite()
        || beats <= 0.
    {
        return Err("The source audio metadata is invalid.".into());
    }
    let filename = format!("original.{codec}");
    let digest = digest.to_ascii_lowercase();
    let preset = json!({
        "format": "songwalker-preset", "version": 1, "name": "Source Audio", "category": "sampler", "tags": [],
        "node": {"type": "sampler", "config": {"oneShot": false, "zones": [{
            "keyRange": {"low": 0, "high": 127},
            "pitch": {"rootNote": 60, "fineTuneCents": 0, "fixedPitch": true},
            "sampleRate": rate,
            "audio": {"type": "external", "path": filename, "codec": codec, "sha256": digest}
        }]}}
    }).to_string();
    let preset_hash = format!("{:x}", Sha256::digest(preset.as_bytes()));
    let index = json!({
        "format": "songwalker-index", "version": 1, "name": "Project samples",
        "entries": [{"type": "preset", "name": "Source Audio", "path": "source-audio.json", "category": "sampler", "tags": []}],
        "integrity": {"source-audio.json": preset_hash, (filename.as_str()): digest}
    }).to_string();
    let index_hash = format!("{:x}", Sha256::digest(index.as_bytes()));
    let source = format!(
        "library(\"ProjectSamples\", \"./{INDEX}\", \"{index_hash}\");\nconst SourceRecording = loadPreset(\"ProjectSamples/Source Audio\");\nSourceAudio();\n{source}\ntrack SourceAudio() {{\n    track.instrument = SourceRecording;\n    C4@{beats:.6}\n}}\n"
    );
    Ok(ReferencePlan {
        source,
        audio_path: format!("project-samples/{filename}"),
        assets: vec![
            Asset {
                path: INDEX,
                contents: index,
            },
            Asset {
                path: PRESET,
                contents: preset,
            },
        ],
    })
}
