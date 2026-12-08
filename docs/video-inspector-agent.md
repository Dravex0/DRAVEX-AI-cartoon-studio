# DRAVEX Video Inspector AI

The Video Inspector is a local, evidence-first QA agent for the rendered film artifact.

## What it can measure today

- Seek through a decoded HTML video and capture actual RGBA frame samples. Before retaining each sample, downsample it to a configurable maximum dimension (384 pixels by default, 64–1024 supported); the report preserves both inspected and original source dimensions. This bounds retained frame memory on phones, although the browser still briefly decodes one source-resolution frame at a time.
- Flag near-black frames, low-detail frames, and consecutive samples with identical fingerprints from a uniform 32×32-or-smaller pixel grid (a warning, not proof of a freeze).
- Estimate visible pixel change between sampled frames and flag very-low-motion footage for review. This is a pixel-change heuristic, not recognition of character movement; camera cuts, lighting changes, particles, and compression noise can affect it.
- Compare sampled frame span with an expected duration and check supplied storyboard scene-boundary metadata.
- Build scene expectations from the active storyboard and the explicit per-scene cast, enriching only those named cast members with matching Character Bible species, visual description, clothing, distinctive features, and colors. Explicit interaction links and authored action-timeline phases are carried as context; an empty scene cast remains empty rather than inheriting the protagonist or unrelated profiles. This is grounded planning metadata, not visual recognition.
- Pass each scene's expected visible action, scene ID, cast, and camera direction into the semantic adapter. A model cannot mark actions verified with a bare boolean: every expected action needs scene-linked evidence, a matching actor when the cast is specified, a timestamp inside the sampled timeline, a non-empty observation, and confidence between 0.70 and 1.00.
- Decode the exported WebM locally through Web Audio when supported, then analyze its PCM samples for RMS, silence ratio, and clipping. If decoding fails, preserve an incomplete status when the export was expected to contain sound.
- Return a structured report with evidence, findings, and coverage.

## Optional local frame-caption model

The export panel can optionally load `Xenova/vit-gpt2-image-captioning` through the existing Transformers.js dependency. The first load downloads model weights from Hugging Face; Transformers.js caches them in the browser. After loading, inference is performed locally in the browser. Video frames are converted from in-memory RGBA pixels into small PNG data URLs; they are not uploaded for inference. The adapter samples at most six evenly spaced frames by default and receives the already bounded inspection frames (384 pixels on the longest side by default) to limit mobile memory use. WASM/q8 is the compatibility-first backend.

The model is Apache-2.0 licensed and produces short image captions. Those captions are surfaced as timestamped observations in the inspector report. They are not proof of character identity, object identity, intended action, interaction, emotion, or lip-sync. The inspector therefore keeps `semantic.verified = false` and the overall report incomplete even when captions were generated. A stronger instruction-following vision model and explicit reference-grounded action checks are still required.

## What it does not pretend to understand

Character identity, object identity, action semantics, emotion, and lip-sync correctness still require a stronger vision/audio model adapter and grounded reference data. The app now supplies the storyboard's expected visible action and cast as comparison targets. An adapter must return per-scene actionEvidence (scene ID, actor ID when applicable, observed action, timestamp, confidence, and a short observation); incomplete evidence remains semantic.status = "unverified" and cannot produce a passed report. The 0.70 confidence threshold is a conservative gate, not a calibrated probability guarantee. If no caption adapter is configured, the report says `semantic.status = "not-configured"` and `verified = false`. Pixel statistics and generic image captions are not presented as verified character recognition or action understanding.

Audio analysis also requires real PCM samples to be supplied by the caller. The agent does not infer audibility from the mere presence of an audio track.

## Browser integration

Call `inspectVideoElement(video, options)` with the actual downloaded WebM opened in a video element. The agent seeks across the finite-duration timeline and captures frames locally through Canvas. Pass measured PCM evidence through `audioEvidence` when available. The app's Video Inspector attempts this decode directly from the same local Blob URL used by the player and download link. The caller should retain the returned report with the film project and block a "fully verified" badge whenever required evidence is missing.

A MediaRecorder WebM whose duration remains `Infinity` cannot receive a full-timeline pass through this API. It must first be remuxed/finalized or inspected by a streaming sampler that observes playback through the `ended` event; the agent deliberately refuses to claim complete coverage.

## Privacy and cost

No paid inference API or mandatory cloud inference is used. The optional caption model requires an internet connection for its first model-weight download; the model is then cached by Transformers.js and runs locally. No video frames or prompts are sent to a hosted inference endpoint. The feature adds no new package dependency. Users can continue using pixel/audio inspection without downloading the caption model.


### Interaction-verification contract

A semantic adapter may return `interactionEvidence` entries with `sceneId`, `actorId`, `targetId`, `observedInteraction`, `observation`, numeric `timestamp`, numeric `confidence`, and `matchedExpectedInteraction: true`. When a storyboard scene declares an interaction, the inspector requires a matching actor and target, a timestamp inside the sampled film interval, non-empty visual observation, and confidence from 0.70 through 1.00. Missing or incomplete interaction metadata cannot be silently treated as a pass. This validates the adapter's evidence contract; the current image-caption model does not produce this evidence and therefore cannot verify interactions.


### Per-phase action verification

Authored timeline phases are normalized with a stable phase ID, phase type, actor, description, and normalized scene-time interval (0–1). An adapter that claims semantic verification must return one phaseEvidence item for every valid expected phase: matching scene ID, phase ID and actor ID; a normalized phaseProgress inside that phase's interval; a concrete observed action and visual observation; confidence from 0.70 through 1.00; and matchedExpectedPhase: true. Missing beats, wrong actors, or evidence placed in another phase's time interval keep semantic verification incomplete. This is an evidence-contract gate, not a substitute for a capable vision model; the existing caption model does not generate phase evidence.
