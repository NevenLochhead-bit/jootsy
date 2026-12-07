# Solo save fix and D2L download

## Current focus

Fix the single-window Destiny save conflict and add a downloadable story for D2L. Preserve every existing project, draft, media object and multiplayer card. Work is on `fix/solo-save-version` in `Jootsy/jootsy-solo-save-fix`. No database migration or production data edit is part of this release.

## Save correction

Solo sends its optimistic-concurrency version in `X-Jootsy-Revision`, separate from HTTP cache preconditions. The service accepts the old `If-Match` header as a fallback for already-open clients. Both paths still require the exact current revision while holding the existing project row lock. Missing and stale versions still fail before any write. There is no automatic retry that could overwrite newer writing.

The error now says the window and saved project are out of sync, rather than asserting that another window exists. Existing writing recovery is preserved. An already-open page obtains the corrected client when its author reloads it; no page is forcibly refreshed. Authors should copy any text still in an unsaved card-edit dialog before reloading.

The live error was reproduced in Neven's one project tab after using Refresh. His saved First Snow scenario remained intact, and the rejected action did not create a Destiny. Further regression writes use an in-memory PostgreSQL-compatible fixture, not the hosted database. The local HTTP fixture deliberately removes If-Match to exercise the corrected application header across a transport boundary. The exact hosted header behavior has not been independently captured.

## Download story

An open project's header has **Download story**. It creates one ZIP containing a playable HTML file and READ-ME.txt. Students upload the ZIP to D2L. Readers unzip it and open the HTML file in Chrome or Safari, without a Jootsy account.

The file contains the committed cards and links, all starting scenarios, branches, Wormholes and Jootsy jumps. Images, audio, video and GLB files are embedded, with duplicate attachments included once. The model-viewer runtime is included when needed. External media links and compressed models that require an external decoder may need internet access.

Play offers story choices, Back, Restart and beginning selection. Cards shows the whole submitted system. Student text is inserted as text, serialized data is escaped, and project names are sanitized for filenames. Account records, email addresses, authentication data, deleted cards and drafts are excluded.

Export performs GET requests only and constructs the archive in the browser. It does not flush an editor, commit, discard, rename, update or delete anything. An unfinished writing session blocks download with a message to finish and Commit. Failed attachment reads abort the download and preserve the project.

## Validation

- Full `npm run check` and static build pass, including existing multiplayer/immersive checks and the new export checks.
- The complete API suite passes against disposable PGlite PostgreSQL, including multiplayer, playtest and Solo. Missing revisions leave full Solo state identical. Old and new revision headers both work, and two old/new clients writing from the same revision produce exactly one success and one conflict. The multiplayer snapshots remain identical across Solo checks.
- Export tests verify exact media bytes, model inheritance/override/off choices, attachment deduplication, committed graph and both jump kinds, private-data exclusion, text/filename safety, unfinished-session refusal and attachment-error handling. The reader executes against a DOM fixture and follows both branches, Wormhole, Jootsy, Back, Restart and Cards.
- A real Chrome run on the isolated local service passes email-code login, New world, Destiny, text autosave, Commit and Cards. Attempting Download story with an unfinished session preserves the writing and refuses download. A separate saved media fixture downloads a valid ZIP with three cards, four paths and three embedded files.
- Python's independent ZIP decoder verifies the actual browser download's CRCs, file contents and metadata. The local test account and mail sink are synthetic, with no real emails or hosted writes.
- Browser automation cannot open file URLs in this session. Direct local-file playback, native media playback in that exported file and Safari are manual checks still to complete. The exported reader's execution and transitions are covered by the DOM fixture; do not describe that as a browser or WebGL playback test.

## Release boundaries

Only Solo client code, Solo version validation and test/documentation files change. The multiplayer API, shared reader, map, storage routes, account sessions, schema and migration history are unchanged. Publish from the current production Git base and verify the deployed files after the build. Production smoke checks must be read-only, with no edits to students' projects.
