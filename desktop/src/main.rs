mod audio_check;
mod documents;
mod midi;

use tauri::{
    Emitter,
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
};

#[tauri::command]
fn songwalker_editor_ready() {
    eprintln!("Songwalker editor initialized");
}

fn main() -> tauri::Result<()> {
    tauri::Builder::default()
        .manage(midi::MidiConnection::default())
        .manage(audio_check::NativeAudioCheck::default())
        .invoke_handler(tauri::generate_handler![
            documents::songwalker_open,
            documents::songwalker_save,
            midi::songwalker_midi_ports,
            midi::songwalker_midi_connect,
            midi::songwalker_midi_disconnect,
            audio_check::songwalker_start_audio_check,
            audio_check::songwalker_stop_audio_check,
            songwalker_editor_ready,
        ])
        .menu(|app| {
            let settings =
                MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
            let open = MenuItem::with_id(app, "open", "Open…", true, Some("CmdOrCtrl+O"))?;
            let save = MenuItem::with_id(app, "save", "Save", true, Some("CmdOrCtrl+S"))?;
            let app_menu = Submenu::with_items(
                app,
                "Songwalker",
                true,
                &[&settings, &PredefinedMenuItem::quit(app, None)?],
            )?;
            let file = Submenu::with_items(app, "File", true, &[&open, &save])?;
            let edit = Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?;
            let window = Submenu::with_items(
                app,
                "Window",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, None)?,
                    &PredefinedMenuItem::fullscreen(app, None)?,
                ],
            )?;
            Menu::with_items(app, &[&app_menu, &file, &edit, &window])
        })
        .on_menu_event(|app, event| {
            let action = event.id().as_ref();
            if matches!(action, "settings" | "open" | "save") {
                let _ = app.emit_to("main", "songwalker-menu", action);
            }
        })
        .run(tauri::generate_context!())
}
