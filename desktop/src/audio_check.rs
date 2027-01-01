use std::sync::{
    Arc, Mutex,
    atomic::{AtomicU32, Ordering},
    mpsc,
};

use crossbeam_channel::{Sender, bounded};
use songwalker_vsti::{
    editor::{EditorEvent, visualizer::VisualizerState},
    standalone::{audio_backend::AudioBackend, params::StandaloneParams},
};

#[derive(Clone, Default)]
pub struct NoteOutput(Arc<Mutex<ActiveNotes>>);

#[derive(Default)]
struct ActiveNotes {
    sender: Option<Sender<EditorEvent>>,
    held: u128,
}

impl NoteOutput {
    pub fn receive(&self, bytes: &[u8]) {
        let Some(event) = diagnostic_note(bytes) else {
            return;
        };
        if let Ok(mut output) = self.0.try_lock() {
            let held = match &event {
                EditorEvent::NoteOn { note, .. } => output.held | (1 << note),
                EditorEvent::NoteOff { note, .. } => output.held & !(1 << note),
                EditorEvent::StopPreview => 0,
            };
            if output
                .sender
                .as_ref()
                .is_some_and(|sender| sender.try_send(event).is_ok())
            {
                output.held = held;
            }
        }
    }

    pub fn release(&self) {
        if let Ok(mut output) = self.0.lock() {
            if let Some(sender) = &output.sender {
                let mut held = output.held;
                while held != 0 {
                    let note = held.trailing_zeros() as u8;
                    let _ = sender.try_send(EditorEvent::NoteOff {
                        slot_index: 0,
                        note,
                    });
                    held &= held - 1;
                }
            }
            output.held = 0;
        }
    }
}

fn diagnostic_note(bytes: &[u8]) -> Option<EditorEvent> {
    let &[status, note, velocity] = bytes else {
        return None;
    };
    if note > 127 || velocity > 127 {
        return None;
    }
    match (status & 0xf0, velocity) {
        (0x80, _) | (0x90, 0) => Some(EditorEvent::NoteOff {
            slot_index: 0,
            note,
        }),
        (0x90, _) => Some(EditorEvent::NoteOn {
            slot_index: 0,
            note,
            velocity: velocity as f32 / 127.0,
        }),
        _ => None,
    }
}

struct Session {
    stop: mpsc::Sender<()>,
    thread: std::thread::JoinHandle<()>,
    #[cfg(test)]
    meter: Arc<VisualizerState>,
}

#[derive(Default)]
pub struct NativeAudioCheck {
    output: NoteOutput,
    session: Mutex<Option<Session>>,
}

impl NativeAudioCheck {
    pub fn output(&self) -> NoteOutput {
        self.output.clone()
    }

    fn start(&self) -> Result<String, String> {
        let mut session = self
            .session
            .lock()
            .map_err(|_| "Audio output is unavailable.")?;
        if session.is_some() {
            return Err("The native audio check is already running.".into());
        }
        let (stop, until_stop) = mpsc::channel();
        let (ready, started) = mpsc::sync_channel(0);
        let (note_tx, note_rx) = bounded(1024);
        let visualizer = Arc::new(VisualizerState::new(512));
        #[cfg(test)]
        let meter = visualizer.clone();
        let thread = std::thread::Builder::new()
            .name("songwalker-audio-check".into())
            .spawn(move || {
                let (_midi_tx, midi_rx) = bounded(1);
                let (_preset_tx, preset_rx) = bounded(1);
                let params = StandaloneParams::default();
                // Deliberate headroom for the simple default tone and chord checks.
                params
                    .master_volume
                    .store(0.18_f32.to_bits(), Ordering::Relaxed);
                let mut backend = AudioBackend::new(
                    48_000.0,
                    midi_rx,
                    note_rx,
                    preset_rx,
                    params,
                    visualizer,
                    Arc::new(AtomicU32::new(0)),
                );
                let device = backend.start_default();
                let keep_running = device.is_ok();
                if ready.send(device).is_ok() && keep_running {
                    let _ = until_stop.recv();
                }
            })
            .map_err(|error| error.to_string())?;
        let device = started.recv().map_err(|error| error.to_string())??;
        self.output
            .0
            .lock()
            .map_err(|_| "MIDI output is unavailable.")?
            .sender = Some(note_tx);
        *session = Some(Session {
            stop,
            thread,
            #[cfg(test)]
            meter,
        });
        Ok(device)
    }

    fn stop(&self) {
        if let Ok(mut session) = self.session.lock() {
            if let Ok(mut output) = self.output.0.lock() {
                *output = ActiveNotes::default();
            }
            if let Some(Session { stop, thread, .. }) = session.take() {
                drop(stop);
                let _ = thread.join();
            }
        }
    }
}

#[tauri::command]
pub async fn songwalker_start_audio_check(app: tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || app.state::<NativeAudioCheck>().start())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn songwalker_stop_audio_check(state: tauri::State<'_, NativeAudioCheck>) {
    state.stop();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_audition_targets_one_slot_and_handles_zero_velocity() {
        assert!(matches!(
            diagnostic_note(&[0x91, 60, 90]),
            Some(EditorEvent::NoteOn {
                slot_index: 0,
                note: 60,
                ..
            })
        ));
        assert!(matches!(
            diagnostic_note(&[0x91, 60, 0]),
            Some(EditorEvent::NoteOff {
                slot_index: 0,
                note: 60
            })
        ));
        assert!(diagnostic_note(&[0xb1, 64, 127]).is_none());
    }

    #[test]
    #[ignore = "requires the Mac's physical audio output"]
    fn opens_and_releases_native_output_using_the_standalone_backend() {
        let check = NativeAudioCheck::default();
        let device = check.start().unwrap();
        assert!(!device.is_empty());
        let meter = check
            .session
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .meter
            .clone();
        let output = check.output();
        output.receive(&[0x90, 69, 100]);
        for _ in 0..40 {
            if meter.peak_levels().0 > 0.001 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        output.release();
        let (left, right) = meter.peak_levels();
        assert!((0.001..0.18).contains(&left) && (0.001..0.18).contains(&right));
        eprintln!(
            "Standalone backend reached {device} with native stereo peaks {left:.4}, {right:.4}"
        );
        check.stop();
        check.start().unwrap();
        check.stop();
    }
}
