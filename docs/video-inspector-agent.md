# DRAVEX Video Inspector AI

The Video Inspector is a local, evidence-first QA agent for the rendered film artifact.

## What it can measure today

- Seek through a decoded HTML video and capture actual RGBA frame samples.
- Flag near-black frames, low-detail frames, and consecutive samples with identical fingerprints from a uniform 32×32-or-smaller pixel grid (a warning, not proof of a freeze).
- Estimate visible pixel change between sampled frames and flag very-low-motion footage for review. This is a pixel-change heuristic, not recognition of character movement; camera cuts, lighting changes, particles, and compression noise can affect it.
- Compare sampled frame span with an expected duration and check supplied storyboard scene-boundary metadata.
- Decode the exported WebM locally through Web Audio when supported, then analyze its PCM samples for RMS, silence ratio, and clipping. If decoding fails, preserve an incomplete status when the export was expected to contain sound.
- Return a structured report with evidence, findings, and coverage.

## What it does not pretend to understand

Character identity, object identity, action semantics, emotion, and lip-sync correctness require a real vision/audio model adapter and grounded reference data. If no adapter is configured, the report says `semantic.status = "not-configured"` and `verified = false`. Pixel statistics are not presented as character recognition.

Audio analysis also requires real PCM samples to be supplied by the caller. The agent does not infer audibility from the mere presence of an audio track.

## Browser integration

Call `inspectVideoElement(video, options)` with the actual downloaded WebM opened in a video element. The agent seeks across the finite-duration timeline and captures frames locally through Canvas. Pass measured PCM evidence through `audioEvidence` when available. The app's Video Inspector attempts this decode directly from the same local Blob URL used by the player and download link. The caller should retain the returned report with the film project and block a "fully verified" badge whenever required evidence is missing.

A MediaRecorder WebM whose duration remains `Infinity` cannot receive a full-timeline pass through this API. It must first be remuxed/finalized or inspected by a streaming sampler that observes playback through the `ended` event; the agent deliberately refuses to claim complete coverage.

## Privacy and cost

No uploads, paid APIs, external services, model downloads, or new dependencies are used by this first implementation. Video frames are read locally in the browser.
