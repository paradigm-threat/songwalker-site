use std::io::SeekFrom;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::{MediaSource, MediaSourceStream, MediaSourceStreamOptions};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

pub fn stream(
    mut source: Box<dyn MediaSource>,
    mut samples: impl FnMut(&[f32], u32) -> Result<(), String>,
) -> Result<(String, u32, u64), String> {
    let mut header = [0; 12];
    source
        .read_exact(&mut header)
        .map_err(|_| "The audio file is incomplete.")?;
    let kind = match &header[..4] {
        b"RIFF" if &header[8..] == b"WAVE" => "wav",
        b"fLaC" => "flac",
        _ if &header[..3] == b"ID3" || header[0] == 0xff && header[1] & 0xe0 == 0xe0 => "mp3",
        _ => return Err("Choose a WAV, MP3 or FLAC audio file.".into()),
    };
    source
        .seek(SeekFrom::Start(0))
        .map_err(|error| error.to_string())?;
    let mut hint = Hint::new();
    hint.with_extension(kind);
    let reader = MediaSourceStream::new(source, MediaSourceStreamOptions::default());
    let mut format = symphonia::default::get_probe()
        .format(
            &hint,
            reader,
            &FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &MetadataOptions::default(),
        )
        .map_err(|error| error.to_string())?
        .format;
    let track = format
        .default_track()
        .filter(|track| track.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or("The file does not contain decodable audio.")?;
    let id = track.id;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|error| error.to_string())?;
    let mut mono = Vec::new();
    let mut rate = 0;
    let mut frames = 0u64;
    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(Error::IoError(error)) if error.kind() == std::io::ErrorKind::UnexpectedEof => {
                break
            }
            Err(error) => return Err(error.to_string()),
        };
        if packet.track_id() != id {
            continue;
        }
        let audio = decoder
            .decode(&packet)
            .map_err(|error| format!("Audio decoding failed: {error}"))?;
        let spec = *audio.spec();
        if !(8_000..=192_000).contains(&spec.rate)
            || spec.channels.count() > 8
            || (rate != 0 && spec.rate != rate)
        {
            return Err(
                "Use a recording with a fixed rate between 8 and 192 kHz and at most 8 channels."
                    .into(),
            );
        }
        rate = spec.rate;
        let mut buffer = SampleBuffer::<f32>::new(audio.capacity() as u64, spec);
        buffer.copy_interleaved_ref(audio);
        mono.clear();
        // Use the average for analysis only. The original is stored separately.
        mono.extend(
            buffer
                .samples()
                .chunks_exact(spec.channels.count())
                .map(|frame| (frame.iter().sum::<f32>() / frame.len() as f32).clamp(-1.0, 1.0)),
        );
        if mono.iter().any(|value| !value.is_finite()) {
            return Err("The recording contains invalid samples.".into());
        }
        frames += mono.len() as u64;
        samples(&mono, rate)?;
    }
    if frames == 0 {
        return Err("The recording has no audio samples.".into());
    }
    Ok((kind.into(), rate, frames))
}
