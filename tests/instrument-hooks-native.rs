use relay_runtime::{analyze, parse, value_to_vnode, PropValue, Runtime, VNode};
use serde_json::json;
use songwalker_core::instrument_editor::{editor_schema, validate_editor_values};
use std::{env, fs, path::PathBuf};

fn main() {
    let directory = PathBuf::from(env::args_os().nth(1).expect("hook directory"));
    for (template, sample) in [
        ("oscillator", json!({"mixer": 0.42})),
        ("voice", json!({"preset": "soft"})),
        ("chip", json!({"mode": "song", "track": 1})),
        ("kit", json!({"aliases": {"kick": {"note": "C4"}}})),
        ("sampler", json!({"low": 12, "high": 92, "root": 60})),
    ] {
        let source = fs::read_to_string(directory.join(format!("{template}.jsx"))).unwrap();
        let program = parse(&source).unwrap();
        let analysis = analyze(&program).unwrap();
        let value = Runtime::new(program, analysis).run().unwrap();
        let VNode::Element {
            tag,
            props,
            children,
            ..
        } = value_to_vnode(&value).normalize()
        else {
            panic!("{template} did not render an editor");
        };
        assert_eq!(tag, "songwalkerInstrumentEditor");
        assert!(children.is_empty());
        assert_eq!(props.len(), 2);
        assert_eq!(props["template"], PropValue::String(template.into()));
        let schema = editor_schema(template).unwrap();
        assert_eq!(
            props["version"],
            PropValue::String(schema["version"].to_string())
        );
        assert_eq!(schema["template"], template);
        validate_editor_values(template, sample.as_object().unwrap()).unwrap();
    }
    println!("All five instrument hooks match the native Rust editor contract.");
}
