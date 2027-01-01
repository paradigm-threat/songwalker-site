"""Score generated fixtures against independent event and grid schedules."""
import argparse
import json
import math
import re
import subprocess
from pathlib import Path


def metrics(expected, predicted, match):
    # Maximum-cardinality matching. A repeated estimate earns at most one true positive.
    assigned = {}
    edges = [[i for i, actual in enumerate(predicted) if match(wanted, actual)] for wanted in expected]

    def find(index, visited):
        for actual in edges[index]:
            if actual in visited:
                continue
            visited.add(actual)
            if actual not in assigned or find(assigned[actual], visited):
                assigned[actual] = index
                return True
        return False

    true = sum(find(index, set()) for index in range(len(expected)))
    count = len(predicted) + len(expected)
    return {
        "expected": len(expected), "found": len(predicted), "matched": true,
        "precision": round(true / len(predicted), 3) if predicted else None,
        "recall": round(true / len(expected), 3) if expected else None,
        "f1": round(2 * true / count, 3) if count else None,
    }


def onset(expected, predicted):
    cents = (predicted["midi"] - expected["midi"]) * 100
    if predicted["pitch_hz"]:
        hz = 440 * 2 ** ((expected["midi"] - 69) / 12)
        cents = 1200 * math.log2(predicted["pitch_hz"] / hz)
    return abs(predicted["start"] - expected["start"]) <= 0.05 and abs(cents) <= 50


def offset(expected, predicted):
    return onset(expected, predicted) and abs(predicted["end"] - expected["end"]) <= max(
        0.05, (expected["end"] - expected["start"]) * 0.2,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("analyzer", type=Path)
    parser.add_argument("fixtures", type=Path)
    parser.add_argument("--compiler", type=Path)
    parser.add_argument("--release-gate", action="store_true")
    options = parser.parse_args()
    results = []
    for path in sorted(options.fixtures.glob("*.wav")):
        truth = json.loads(path.with_suffix(".json").read_text())
        process = subprocess.run(["/usr/bin/time", "-lp", str(options.analyzer), str(path)], capture_output=True, text=True)
        if process.returncode:
            results.append({"fixture": path.stem, "error": process.stderr.strip()})
            continue
        report = json.loads(process.stdout)
        project = path.with_suffix(".sw")
        project.write_text(report["draft"])
        reopen = subprocess.run([str(options.compiler), "format", "--signature", str(project)], capture_output=True, text=True) if options.compiler else None
        roles = sorted({note["role"] for note in truth["notes"]})
        row = {
            "fixture": path.stem, "texture": report["texture"], "source_count": report["source_count"],
            "beat": metrics(truth["beats"], report["grid"]["beats"], lambda a, b: abs(a - b) <= 0.07),
            "downbeat": metrics(truth["downbeats"], report["grid"]["downbeats"], lambda a, b: abs(a - b) <= 0.07),
            "drums": metrics(truth["hits"], report["percussion"], lambda a, b: abs(a - b) <= 0.05),
            "estimated_bpm": report["grid"]["bpm"], "meter": report["grid"]["meter"], "annotated_meters": truth["meters"],
            "note_onsets": metrics(truth["notes"], report["pitched"], onset),
            "notes_with_release": metrics(truth["notes"], report["pitched"], offset),
            "role_recall_without_attribution": {role: metrics(
                [note for note in truth["notes"] if note["role"] == role], report["pitched"], onset
            )["recall"] for role in roles},
            "bends": [{"start": note["start"], "expected_cents": note["bend_cents"],
                       "estimated_cents": [round(max((abs(c) for _, c in candidate["bends"]), default=0), 1)
                                           for candidate in report["pitched"] if onset(note, candidate)]}
                      for note in truth["notes"] if "bend_cents" in note],
            "source_duration_error": round(report["duration"] - truth["duration"], 6),
            "project_reopened": reopen.returncode == 0 if reopen else None,
            "time_seconds": float(re.search(r"^real (\S+)", process.stderr, re.M)[1]),
            "peak_rss_bytes": int(re.search(r"^\s*(\d+)\s+maximum resident set size", process.stderr, re.M)[1]),
        }
        if reopen and reopen.returncode:
            row["project_error"] = reopen.stderr
        results.append(row)
    if not options.release_gate:
        print(json.dumps(results, indent=2))
        return
    by_fixture = {result["fixture"]: result for result in results}
    failures = ["No independently reviewed real recordings or measured four-stem separation."]
    for name in ("solo", "chords", "drums", "dense", "changing-grid", "chunk-boundaries"):
        row = by_fixture.get(name)
        if not row or row.get("error") or not row["project_reopened"]:
            failures.append(f"{name}: project reopen was not verified.")
            continue
        if row["beat"]["expected"] and (row["beat"]["f1"] or 0) < 0.90:
            failures.append(f"{name}: beat F1 is below 0.90.")
        if row["downbeat"]["expected"] and (row["downbeat"]["f1"] or 0) < 0.85:
            failures.append(f"{name}: downbeat F1 is below 0.85.")
        if row["drums"]["expected"] and (row["drums"]["f1"] or 0) < 0.75:
            failures.append(f"{name}: drum F1 is below 0.75.")
    dense = by_fixture.get("dense", {})
    if (dense.get("note_onsets", {}).get("f1") or 0) < 0.70 or (dense.get("notes_with_release", {}).get("f1") or 0) < 0.55:
        failures.append("dense: note onset or release F1 is below the proposed threshold before stem attribution.")
    if not by_fixture.get("changing-grid", {}).get("meter"):
        failures.append("changing-grid: the annotated meter change was not detected.")
    print(json.dumps({"release_ready": not failures, "failures": failures, "fixtures": results}, indent=2))
    raise SystemExit(bool(failures))


if __name__ == "__main__":
    main()
