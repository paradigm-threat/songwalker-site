use std::sync::Mutex;

use midir::{Ignore, MidiInput, MidiInputConnection};
use serde::Serialize;
use tauri::ipc::Channel;

use crate::audio_check::{NativeAudioCheck, NoteOutput};

#[derive(Default)]
pub struct MidiConnection(Mutex<State>);

#[derive(Default)]
struct State {
    generation: u32,
    connection: Option<MidiInputConnection<(Channel<Vec<u8>>, NoteOutput)>>,
}

#[derive(Serialize)]
pub struct MidiPort {
    id: String,
    name: String,
}

fn input() -> Result<MidiInput, String> {
    let mut input = MidiInput::new("Songwalker").map_err(|error| error.to_string())?;
    input.ignore(Ignore::All);
    Ok(input)
}

fn channel_message(message: &[u8]) -> bool {
    match message {
        [status, a, b] if matches!(status & 0xf0, 0x80 | 0x90 | 0xa0 | 0xb0 | 0xe0) => {
            *a < 128 && *b < 128
        }
        [status, value] if status & 0xf0 == 0xd0 => *value < 128,
        _ => false,
    }
}

#[tauri::command]
pub fn songwalker_midi_ports() -> Result<Vec<MidiPort>, String> {
    let midi = input()?;
    Ok(midi
        .ports()
        .iter()
        .filter_map(|port| {
            let name = midi.port_name(port).ok()?;
            Some(MidiPort {
                id: port.id(),
                name,
            })
        })
        .collect())
}

#[tauri::command]
pub fn songwalker_midi_connect(
    state: tauri::State<'_, MidiConnection>,
    native: tauri::State<'_, NativeAudioCheck>,
    port_id: String,
    messages: Channel<Vec<u8>>,
) -> Result<u32, String> {
    let midi = input()?;
    let port = midi
        .find_port_by_id(port_id)
        .ok_or("The MIDI input disconnected.")?;
    let mut state = state.0.lock().map_err(|_| "MIDI input unavailable.")?;
    let connection = midi
        .connect(
            &port,
            "Songwalker editor",
            |_, bytes, (messages, output)| {
                if channel_message(bytes) {
                    output.receive(bytes);
                    let _ = messages.send(bytes.to_vec());
                }
            },
            (messages, native.output()),
        )
        .map_err(|err| format!("Could not connect the MIDI input: {err}"))?;
    state.generation = state.generation.wrapping_add(1);
    drop(state.connection.take());
    native.output().release();
    state.connection = Some(connection);
    Ok(state.generation)
}

#[tauri::command]
pub fn songwalker_midi_disconnect(
    state: tauri::State<'_, MidiConnection>,
    native: tauri::State<'_, NativeAudioCheck>,
    generation: u32,
) {
    if let Ok(mut state) = state.0.lock() {
        if state.generation == generation {
            drop(state.connection.take());
            native.output().release();
        }
    }
}
