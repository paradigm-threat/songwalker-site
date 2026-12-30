
## Audio QA

The Audio QA workspace tab checks compiled notation against optional
pitch-class rules, analyzes the first 90 seconds of a Songwalker render or
export, and measures a local PCM WAV. It runs the shared Rust analyzer in a
worker. Selecting a finding plays from its timestamp. A score finding can
also open its authored note in Code when the source span belongs to the open
file. The report shows the analyzed time and inconclusive pitch windows.

The editor installs its QA-enabled Songwalker SDK from the GitLab revision
in `package-lock.json`. Run `npm ci` before building the editor, then run
`SONGWALKER_QUALITY_ONLY=1 npm run test:browser`.
