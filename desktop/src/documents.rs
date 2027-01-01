use std::{
    fs,
    io::{self, Write},
    path::Path,
};
use tauri::ipc::{InvokeBody, Request, Response};

const SONG_TYPES: &[&str] = &["sw", "swa", "txt", "mid", "midi"];

#[tauri::command]
pub async fn songwalker_open() -> Result<Response, String> {
    let Some(file) = rfd::AsyncFileDialog::new()
        .add_filter("Songwalker songs and MIDI", SONG_TYPES)
        .pick_file()
        .await
    else {
        return Ok(Response::new(Vec::<u8>::new()));
    };
    let path = file.path().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || read_file(&path))
        .await
        .map_err(|err| err.to_string())?
        .map(Response::new)
        .map_err(|err| format!("Could not open the song: {err}"))
}

fn read_file(path: &Path) -> io::Result<Vec<u8>> {
    let name = path
        .file_name()
        .ok_or(io::ErrorKind::InvalidInput)?
        .to_string_lossy();
    let contents = fs::read(path)?;
    let mut data = Vec::with_capacity(4 + name.len() + contents.len());
    data.extend_from_slice(&(name.len() as u32).to_le_bytes());
    data.extend_from_slice(name.as_bytes());
    data.extend(contents);
    Ok(data)
}

#[tauri::command]
pub async fn songwalker_save(request: Request<'_>) -> Result<bool, String> {
    let name = request
        .headers()
        .get("songwalker-filename")
        .and_then(|value| value.to_str().ok())
        .filter(|name| Path::new(name).file_name().and_then(|value| value.to_str()) == Some(*name))
        .ok_or("Missing song filename.")?;
    let extension = Path::new(name)
        .extension()
        .and_then(|value| value.to_str())
        .filter(|extension| SONG_TYPES.contains(extension))
        .ok_or("Unsupported song format.")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Missing song data.".into());
    };
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_file_name(name)
        .add_filter("Songwalker file", &[extension])
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let path = file.path().to_path_buf();
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || write_file(&path, &bytes))
        .await
        .map_err(|err| err.to_string())?
        .map_err(|err| format!("Could not save the song: {err}"))?;
    Ok(true)
}

fn write_file(path: &Path, data: &[u8]) -> io::Result<()> {
    let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let mut pending = tempfile::NamedTempFile::new_in(dir)?;
    pending.write_all(data)?;
    pending.as_file().sync_all()?;
    pending.persist(path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_and_reads_binary_without_touching_the_name() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Étude.swa");
        let bytes = [0, 0xff, 0xA0];
        write_file(&path, &bytes).unwrap();
        let packet = read_file(&path).unwrap();
        let length = u32::from_le_bytes(packet[..4].try_into().unwrap()) as usize;
        assert_eq!(&packet[4..4 + length], "Étude.swa".as_bytes());
        assert_eq!(&packet[4 + length..], &bytes);
    }
}
