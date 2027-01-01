use songwalker_note_engine::wave::{analyze, draft, DraftOptions};
use std::{env, fs::File, process::ExitCode};

fn run() -> Result<(), String> {
    let path = env::args_os()
        .nth(1)
        .ok_or("Pass a WAV, MP3 or FLAC fixture.")?;
    let source = File::open(path).map_err(|error| error.to_string())?;
    let cancel_at = env::var("WAVE_CANCEL_AT")
        .ok()
        .and_then(|value| value.parse::<f64>().ok());
    let report = analyze(Box::new(source), |state| {
        cancel_at.is_none_or(|max| state.seconds < max)
    })?;
    let mut result = serde_json::to_value(&report).map_err(|error| error.to_string())?;
    let bpm = report.grid.bpm.unwrap_or(120.);
    let project = draft(
        &report,
        DraftOptions {
            bpm,
            meter: 4,
            downbeat: 0.,
            quantize: 0,
            pitched: true,
            percussion: true,
        },
    )?;
    result["draft"] = project.into();
    println!(
        "{}",
        serde_json::to_string(&result).map_err(|error| error.to_string())?
    );
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
