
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


## Shared Music player

The Player tab and Player-only mode mount a single ClevOS Home Music component. The
shared queue owns listening playback. Studio uses the SongWalker engine to play song
projects and keeps its live instrument audition separate.

For a site build, check out ClevOS Home at the revision in `scripts/music-ui.rev`.
Run `bash scripts/stage-shared-player.sh /path/to/clevos-home`, then
`npm run build:instrument-hooks` and `npm run build:site`. The site build checks
the Music revision and required assets. The generated assets belong in deployment
artifacts. For the shared playback regression, run
`SONGWALKER_LIBRARY_ONLY=1 npm run test:browser` against that build.
