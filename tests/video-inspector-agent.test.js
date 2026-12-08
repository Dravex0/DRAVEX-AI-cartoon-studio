import test from "node:test";
import assert from "node:assert/strict";
import { analyzeVideoEvidence, buildCharacterGroundedActionExpectations, inspectVideoElement } from "../src/video-inspector-agent.js";

function frame(timestamp, color = [80, 120, 160]) {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = color[0]; data[index + 1] = color[1]; data[index + 2] = color[2]; data[index + 3] = 255;
  }
  return { timestamp, width: 4, height: 4, data };
}

function detailedFrame(timestamp, color = [80, 120, 160]) {
  const sample = frame(timestamp, color);
  for (let pixel = 0; pixel < 16; pixel += 1) {
    const offset = pixel * 4;
    const variation = pixel % 2 === 0 ? -24 : 24;
    sample.data[offset] = Math.max(0, Math.min(255, color[0] + variation));
    sample.data[offset + 1] = Math.max(0, Math.min(255, color[1] + variation));
    sample.data[offset + 2] = Math.max(0, Math.min(255, color[2] + variation));
  }
  return sample;
}

function reversedDetailedFrame(timestamp, color = [80, 120, 160]) {
  const sample = frame(timestamp, color);
  for (let pixel = 0; pixel < 16; pixel += 1) {
    const offset = pixel * 4;
    const variation = pixel % 2 === 0 ? 24 : -24;
    sample.data[offset] = Math.max(0, Math.min(255, color[0] + variation));
    sample.data[offset + 1] = Math.max(0, Math.min(255, color[1] + variation));
    sample.data[offset + 2] = Math.max(0, Math.min(255, color[2] + variation));
  }
  return sample;
}

test("video inspector measures decoded frames and reports coverage", () => {
  const report = analyzeVideoEvidence({ frames: [detailedFrame(0), detailedFrame(1, [100, 140, 180])] });
  assert.equal(report.agent, "DRAVEX Video Inspector");
  assert.equal(report.coverage.sampledFrames, 2);
  assert.equal(report.coverage.sampledSpanSeconds, 1);
  assert.equal(report.semantic.status, "not-configured");
  assert.equal(report.semantic.verified, false);
  assert.equal(report.status, "incomplete");
  assert.equal(report.evidenceComplete, false);
});

test("video inspector flags near-black and low-detail frames", () => {
  const black = frame(0, [0, 0, 0]);
  const flat = frame(1, [120, 120, 120]);
  const report = analyzeVideoEvidence({ frames: [black, flat] });
  assert.ok(report.findings.some(item => item.code === "near-black-frames"));
  assert.ok(report.findings.some(item => item.code === "low-detail-frames"));
  assert.equal(report.status, "incomplete");
  assert.equal(report.evidenceComplete, false);
});

test("video inspector distinguishes likely-static shots from visible pixel movement", () => {
  const still = analyzeVideoEvidence({ frames: [detailedFrame(0), detailedFrame(1)] });
  assert.equal(still.visual.motion.status, "likely-static");
  assert.ok(still.findings.some(item => item.code === "very-low-motion"));

  const moving = analyzeVideoEvidence({
    frames: [detailedFrame(0), reversedDetailedFrame(1)]
  });
  assert.equal(moving.visual.motion.status, "visible-change");
  assert.ok(moving.visual.motion.meanPixelChange > 0);
  assert.ok(!moving.findings.some(item => item.code === "very-low-motion"));
});

test("video inspector flags suspicious frozen samples without claiming certainty", () => {
  const report = analyzeVideoEvidence({ frames: [frame(0), frame(1)] });
  assert.equal(report.visual.possiblyFrozenPairs, 1);
  assert.ok(report.findings.some(item => item.code === "possibly-frozen-video"));
});

test("video inspector compares actual pixel layouts instead of matching only luminance statistics", () => {
  const report = analyzeVideoEvidence({
    frames: [detailedFrame(0), reversedDetailedFrame(1)]
  });
  assert.equal(report.visual.possiblyFrozenPairs, 0);
  assert.ok(!report.findings.some(item => item.code === "possibly-frozen-video"));
});

test("video inspector checks duration and storyboard scene evidence", () => {
  const report = analyzeVideoEvidence({
    frames: [frame(0), frame(1)],
    expectedDurationSeconds: 8,
    expectedSceneCount: 3,
    sceneBoundaries: [0, 1]
  });
  assert.ok(report.findings.some(item => item.code === "duration-mismatch"));
  assert.ok(report.findings.some(item => item.code === "scene-boundary-count-mismatch"));
});

test("audio evidence reports silence and clipping", () => {
  const silent = analyzeVideoEvidence({
    frames: [frame(0), frame(1)],
    audio: { sampleRate: 48000, channels: [new Float32Array(64)] }
  });
  assert.ok(silent.findings.some(item => item.code === "audio-nearly-silent"));
  const clipped = analyzeVideoEvidence({
    frames: [frame(0), frame(1)],
    audio: { sampleRate: 48000, channels: [new Float32Array(64).fill(1)] }
  });
  assert.ok(clipped.findings.some(item => item.code === "audio-clipping"));
});

test("semantic checks remain explicitly unverified without a real analyzer", () => {
  const report = analyzeVideoEvidence({ frames: [frame(0), frame(1)] });
  assert.equal(report.semantic.verified, false);
  assert.match(report.semantic.message, /real vision model adapter/i);
});

test("optional semantic model failures preserve valid pixel and audio inspection", async () => {
  const listeners = new Map();
  let currentTime = 0;
  const video = {
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name, callback) { if (listeners.get(name) === callback) listeners.delete(name); },
    duration: 1, readyState: 2, videoWidth: 4, videoHeight: 4,
    get currentTime() { return currentTime; },
    set currentTime(value) {
      currentTime = value;
      queueMicrotask(() => listeners.get("seeked")?.());
    },
    pause() {},
    get paused() { return true; }
  };
  let frameIndex = 0;
  let receivedExpectedActions = null;
  const expectedActions = [{ sceneId: "scene-1", sceneIndex: 0, action: "The fox opens the door.", actors: ["fox"] }];
  const report = await inspectVideoElement(video, {
    expectedActions,
    captureFrame: () => {
      const index = frameIndex++;
      return detailedFrame(index, index ? [100, 140, 180] : [80, 120, 160]);
    },
    semanticAnalyzer: async input => {
      receivedExpectedActions = input.expectedActions;
      throw new Error("Local model exceeded available memory.");
    }
  });
  assert.equal(report.semantic.status, "unavailable");
  assert.match(report.semantic.message, /exceeded available memory/);
  assert.equal(report.evidenceComplete, false);
  assert.equal(report.status, "incomplete");
  assert.equal(report.coverage.sampledFrames, 2);
  assert.deepEqual(receivedExpectedActions, expectedActions);
  assert.equal(report.actionExpectations.count, 1);
});

test("video inspector rejects missing frames and invalid RGBA buffers", () => {
  assert.throws(() => analyzeVideoEvidence({ frames: [] }), /At least one decoded frame/);
  assert.throws(() => analyzeVideoEvidence({ frames: [{ timestamp: 0, width: 2, height: 2, data: new Uint8Array(3) }] }), /valid RGBA/);
});

test("inspectVideoElement preserves required-audio status when PCM decoding is unavailable", async () => {
  const listeners = new Map();
  let currentTime = 0;
  const video = {
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name, callback) { if (listeners.get(name) === callback) listeners.delete(name); },
    duration: 1, readyState: 2, videoWidth: 4, videoHeight: 4,
    get currentTime() { return currentTime; },
    set currentTime(value) {
      currentTime = value;
      queueMicrotask(() => listeners.get("seeked")?.());
    }
  };
  let frameIndex = 0;
  const report = await inspectVideoElement(video, {
    audioExpected: true,
    captureFrame: () => {
      const index = frameIndex++;
      return detailedFrame(index, index ? [100, 140, 180] : [80, 120, 160]);
    }
  });
  assert.equal(report.audio.status, "not-provided");
  assert.equal(report.evidenceComplete, false);
  assert.equal(report.status, "incomplete");
});

test("inspectVideoElement restores the player's time and playback state after sampling", async () => {
  const listeners = new Map();
  let currentTime = 0.4;
  let paused = false;
  const video = {
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name, callback) { if (listeners.get(name) === callback) listeners.delete(name); },
    duration: 1, readyState: 2, videoWidth: 4, videoHeight: 4,
    get currentTime() { return currentTime; },
    set currentTime(value) {
      currentTime = value;
      queueMicrotask(() => listeners.get("seeked")?.());
    },
    get paused() { return paused; },
    pause() { paused = true; },
    play() { paused = false; return Promise.resolve(); }
  };
  let frameIndex = 0;
  await inspectVideoElement(video, {
    captureFrame: () => detailedFrame(frameIndex++, frameIndex % 2 ? [80, 120, 160] : [100, 140, 180])
  });
  assert.equal(video.currentTime, 0.4);
  assert.equal(video.paused, false);
});

test("inspectVideoElement requires finite duration instead of pretending an Infinity-duration file was fully checked", async () => {
  const video = { addEventListener() {}, removeEventListener() {}, duration: Infinity, readyState: 2, videoWidth: 16, videoHeight: 16 };
  await assert.rejects(() => inspectVideoElement(video), /finite positive video duration/);
});

test("video inspector never reports complete when requested audio evidence is missing", () => {
  const report = analyzeVideoEvidence({ frames: [detailedFrame(0), detailedFrame(1, [100, 140, 180])], audioExpected: true });
  assert.equal(report.status, "incomplete");
  assert.equal(report.evidenceComplete, false);
});

test("video inspector reports passed only with scene-linked evidence for every expected action", () => {
  const expectedActions = [{ sceneId: "scene-1", sceneIndex: 0, action: "The fox opens the door.", actors: ["fox"] }];
  const report = analyzeVideoEvidence({
    frames: [detailedFrame(0), detailedFrame(1, [100, 140, 180])],
    expectedActions,
    audioExpected: true,
    audio: { sampleRate: 48000, channels: [new Float32Array(64).fill(0.1)] },
    semanticAnalysis: {
      status: "analyzed", verified: true, checkedActions: 1,
      actionEvidence: [{
        sceneId: "scene-1", actorId: "FOX", observedAction: "The fox opens the door.",
        observation: "The fox's paw contacts the handle and the door rotates open.",
        timestamp: 0.5, confidence: 0.91, matchedExpectedAction: true
      }]
    }
  });
  assert.equal(report.status, "passed");
  assert.equal(report.semantic.verified, true);
  assert.equal(report.evidenceComplete, true);
});

test("video inspector refuses a bare verified flag without action evidence", () => {
  const report = analyzeVideoEvidence({
    frames: [detailedFrame(0), detailedFrame(1, [100, 140, 180])],
    expectedActions: [{ sceneId: "scene-1", action: "The fox opens the door.", actors: ["fox"] }],
    semanticAnalysis: { status: "analyzed", verified: true, checkedActions: 1 }
  });
  assert.equal(report.semantic.status, "unverified");
  assert.equal(report.semantic.verified, false);
  assert.equal(report.evidenceComplete, false);
  assert.equal(report.status, "incomplete");
});

test("video inspector rejects action evidence with low confidence or the wrong actor", () => {
  const expectedActions = [{ sceneId: "scene-1", action: "The fox opens the door.", actors: ["fox"] }];
  const base = {
    frames: [detailedFrame(0), detailedFrame(1, [100, 140, 180])],
    expectedActions,
    semanticAnalysis: {
      status: "analyzed", verified: true, checkedActions: 1,
      actionEvidence: [{ sceneId: "scene-1", actorId: "cat", observedAction: "Opens door", observation: "A cat opens a door.", timestamp: 0.5, confidence: 0.95, matchedExpectedAction: true }]
    }
  };
  const wrongActor = analyzeVideoEvidence(base);
  assert.equal(wrongActor.semantic.verified, false);
  const lowConfidence = analyzeVideoEvidence({
    ...base,
    semanticAnalysis: { ...base.semanticAnalysis, actionEvidence: [{ ...base.semanticAnalysis.actionEvidence[0], actorId: "fox", confidence: 0.42 }] }
  });
  assert.equal(lowConfidence.semantic.verified, false);
  const nonNumericEvidence = analyzeVideoEvidence({
    ...base,
    semanticAnalysis: { ...base.semanticAnalysis, actionEvidence: [{ ...base.semanticAnalysis.actionEvidence[0], actorId: "fox", timestamp: null, confidence: "0.95" }] }
  });
  assert.equal(nonNumericEvidence.semantic.verified, false);
  const impossibleConfidence = analyzeVideoEvidence({
    ...base,
    semanticAnalysis: { ...base.semanticAnalysis, actionEvidence: [{ ...base.semanticAnalysis.actionEvidence[0], actorId: "FOX", confidence: 1.4 }] }
  });
  assert.equal(impossibleConfidence.semantic.verified, false);
});

test("inspectVideoElement downsamples retained RGBA frames before storing the timeline", async () => {
  const listeners = new Map();
  let currentTime = 0;
  const video = {
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name, callback) { if (listeners.get(name) === callback) listeners.delete(name); },
    duration: 2, readyState: 2, videoWidth: 1280, videoHeight: 720,
    get currentTime() { return currentTime; },
    set currentTime(value) {
      currentTime = value;
      queueMicrotask(() => listeners.get("seeked")?.());
    },
    get paused() { return true; },
    pause() {}
  };
  let captured = 0;
  let semanticFrameSizes = null;
  const report = await inspectVideoElement(video, {
    maxFrameDimension: 384,
    captureFrame: () => {
      captured += 1;
      const data = new Uint8ClampedArray(1280 * 720 * 4);
      for (let offset = 0; offset < data.length; offset += 4) {
        data[offset] = 90 + captured;
        data[offset + 1] = 120;
        data[offset + 2] = 150;
        data[offset + 3] = 255;
      }
      return { width: 1280, height: 720, data };
    },
    semanticAnalyzer: async ({ frames }) => {
      semanticFrameSizes = frames.map(item => ({
        width: item.width,
        height: item.height,
        bytes: item.data.byteLength,
        sourceWidth: item.sourceWidth,
        sourceHeight: item.sourceHeight
      }));
      return { status: "observed", verified: false, observations: [{ timestamp: 0, caption: "A test frame." }] };
    }
  });
  assert.equal(captured, 3);
  assert.deepEqual(semanticFrameSizes, [
    { width: 384, height: 216, bytes: 384 * 216 * 4, sourceWidth: 1280, sourceHeight: 720 },
    { width: 384, height: 216, bytes: 384 * 216 * 4, sourceWidth: 1280, sourceHeight: 720 },
    { width: 384, height: 216, bytes: 384 * 216 * 4, sourceWidth: 1280, sourceHeight: 720 }
  ]);
  assert.deepEqual(report.coverage.frameDimensions, { width: 384, height: 216 });
  assert.deepEqual(report.coverage.sourceFrameDimensions, { width: 1280, height: 720 });
  assert.equal(report.status, "incomplete");
});

test("inspectVideoElement rejects unsafe frame dimension limits", async () => {
  const video = {
    addEventListener() {}, removeEventListener() {},
    duration: 1, readyState: 2, videoWidth: 16, videoHeight: 16
  };
  await assert.rejects(() => inspectVideoElement(video, { maxFrameDimension: 32 }), /Invalid video inspection sampling options/);
});


test("inspection expectations use only each scene's explicit Character Bible cast", () => {
  const bible = [
    { characterId: "Foxy", species: "fox", visualDescription: "Orange fox with a blue scarf.", clothing: "Blue scarf", distinctiveFeatures: "White tail tip", colors: "orange, blue" },
    { characterId: "Bird", species: "bird", visualDescription: "Small yellow bird." },
    { characterId: "Unused", species: "robot", visualDescription: "Silver robot." }
  ];
  const expectations = buildCharacterGroundedActionExpectations([
    {
      id: "scene-1",
      visibleAction: "Foxy opens the wooden door.",
      characters: ["Foxy"],
      interaction: { type: "give", actorId: "Foxy", targetId: "Bird", evidence: "Foxy gives Bird a key." }
    },
    { id: "scene-2", visibleAction: "A wide shot of the empty valley.", characters: [] },
    { id: "scene-3", storyDetail: "Bird flies over the river.", characters: ["bird"] }
  ], bible);
  assert.equal(expectations.length, 3);
  assert.deepEqual(expectations[0].actors, ["Foxy"]);
  assert.deepEqual(expectations[0].expectedCharacters, [{
    characterId: "Foxy", species: "fox", visualDescription: "Orange fox with a blue scarf.",
    clothing: "Blue scarf", distinctiveFeatures: "White tail tip", colors: "orange, blue"
  }]);
  assert.equal(expectations[0].interaction.type, "give");
  assert.deepEqual(expectations[1].actors, []);
  assert.deepEqual(expectations[1].expectedCharacters, []);
  assert.deepEqual(expectations[2].expectedCharacters, [{
    characterId: "bird", species: "bird", visualDescription: "Small yellow bird.",
    clothing: "", distinctiveFeatures: "", colors: ""
  }]);
  assert.ok(expectations.every(item => !item.expectedCharacters.some(profile => profile.characterId === "Unused")));
});

test("analysis report preserves scene-linked Character Bible and interaction context", () => {
  const expectedActions = buildCharacterGroundedActionExpectations([{
    id: "scene-door",
    visibleAction: "Foxy opens the door for Bird.",
    characters: ["Foxy", "Bird"],
    interaction: { type: "help", actorId: "Foxy", targetId: "Bird", evidence: "Foxy helps Bird." },
    actionTimeline: { phases: [{ actorId: "Foxy", action: "open", start: 0, end: 1 }] }
  }], [
    { characterId: "Foxy", species: "fox" },
    { characterId: "Bird", species: "bird" }
  ]);
  const report = analyzeVideoEvidence({
    frames: [detailedFrame(0), detailedFrame(1, [100, 140, 180])],
    expectedActions
  });
  const item = report.actionExpectations.items[0];
  assert.deepEqual(item.expectedCharacters.map(profile => profile.characterId), ["Foxy", "Bird"]);
  assert.equal(item.interaction.type, "help");
  assert.deepEqual(item.phases, [{ phaseId: "phase_1", phase: "action", actorId: "Foxy", action: "open", start: 0, end: 1 }]);
  assert.equal(report.semantic.verified, false);
});


test("video inspector requires scene-linked evidence for every planned interaction", () => {
  const expectedActions = [{
    sceneId: "scene-give",
    action: "Foxy gives Bird a key.",
    actors: ["Foxy", "Bird"],
    interaction: { type: "give", actorId: "Foxy", targetId: "Bird" }
  }];
  const actionEvidence = [{
    sceneId: "scene-give", actorId: "Foxy", observedAction: "Foxy reaches toward Bird.",
    observation: "Foxy is beside Bird.", timestamp: 0.5, confidence: 0.96, matchedExpectedAction: true
  }];
  const base = {
    frames: [detailedFrame(0), detailedFrame(1, [100, 140, 180])],
    expectedActions,
    semanticAnalysis: { status: "analyzed", verified: true, checkedActions: 1, actionEvidence }
  };
  const missingInteraction = analyzeVideoEvidence(base);
  assert.equal(missingInteraction.semantic.status, "unverified");
  assert.equal(missingInteraction.semantic.verified, false);
  assert.deepEqual(missingInteraction.semantic.interactionEvidence, []);

  const wrongTarget = analyzeVideoEvidence({
    ...base,
    semanticAnalysis: {
      ...base.semanticAnalysis,
      interactionEvidence: [{
        sceneId: "scene-give", actorId: "Foxy", targetId: "Cat",
        observedInteraction: "Foxy gives Cat a key.", observation: "A key is passed to Cat.",
        timestamp: 0.5, confidence: 0.96, matchedExpectedInteraction: true
      }]
    }
  });
  assert.equal(wrongTarget.semantic.verified, false);

  const complete = analyzeVideoEvidence({
    ...base,
    semanticAnalysis: {
      ...base.semanticAnalysis,
      interactionEvidence: [{
        sceneId: "scene-give", actorId: "foxy", targetId: "bird",
        observedInteraction: "Foxy gives Bird a key.", observation: "A key passes from Foxy to Bird.",
        timestamp: 0.5, confidence: 0.96, matchedExpectedInteraction: true
      }]
    }
  });
  assert.equal(complete.semantic.verified, true);
  assert.equal(complete.semantic.status, "analyzed");
  assert.equal(complete.evidenceComplete, true);
  assert.equal(complete.semantic.interactionEvidence.length, 1);
});


test("video inspector does not silently skip interaction expectations missing an actor or target", () => {
  const report = analyzeVideoEvidence({
    frames: [detailedFrame(0), detailedFrame(1, [100, 140, 180])],
    expectedActions: [{
      sceneId: "scene-help", action: "Foxy helps Bird.", actors: ["Foxy", "Bird"],
      interaction: { type: "help", actorId: "Foxy", targetId: "" }
    }],
    semanticAnalysis: {
      status: "analyzed", verified: true, checkedActions: 1,
      actionEvidence: [{
        sceneId: "scene-help", actorId: "Foxy", observedAction: "Foxy helps Bird.",
        observation: "Foxy is next to Bird.", timestamp: 0.5, confidence: 0.95, matchedExpectedAction: true
      }]
    }
  });
  assert.equal(report.semantic.status, "unverified");
  assert.equal(report.semantic.verified, false);
  assert.equal(report.evidenceComplete, false);
});


test("video inspector requires time-aligned evidence for every authored action phase", () => {
  const expectedActions = buildCharacterGroundedActionExpectations([{
    id: "scene-sequence",
    visibleAction: "Foxy opens the door and reacts.",
    characters: ["Foxy"],
    actionTimeline: { phases: [
      { id: "prepare", phase: "preparation", actorId: "Foxy", description: "Foxy reaches for the handle.", start: 0, end: 0.25 },
      { id: "open", phase: "action", actorId: "Foxy", description: "Foxy turns the handle and opens the door.", start: 0.25, end: 0.7 },
      { id: "react", phase: "reaction", actorId: "Foxy", description: "Foxy steps back in surprise.", start: 0.7, end: 1 }
    ] }
  }]);
  const base = {
    frames: [detailedFrame(0), detailedFrame(1, [100, 140, 180])],
    expectedActions,
    semanticAnalysis: {
      status: "analyzed", verified: true, checkedActions: 1,
      actionEvidence: [{
        sceneId: "scene-sequence", actorId: "Foxy", observedAction: "Foxy opens the door.",
        observation: "Foxy and the door are visible.", timestamp: 0.5, confidence: 0.95, matchedExpectedAction: true
      }]
    }
  };
  const missingBeat = analyzeVideoEvidence(base);
  assert.equal(missingBeat.semantic.verified, false);
  assert.equal(missingBeat.semantic.status, "unverified");
  assert.deepEqual(missingBeat.semantic.phaseEvidence, []);

  const evidence = [
    { sceneId: "scene-sequence", phaseId: "prepare", actorId: "foxy", observedAction: "Foxy reaches for handle.", observation: "Arm extends toward handle.", phaseProgress: 0.1, confidence: 0.92, matchedExpectedPhase: true },
    { sceneId: "scene-sequence", phaseId: "open", actorId: "Foxy", observedAction: "Foxy turns handle and opens door.", observation: "Door changes from closed to open.", phaseProgress: 0.5, confidence: 0.94, matchedExpectedPhase: true },
    { sceneId: "scene-sequence", phaseId: "react", actorId: "Foxy", observedAction: "Foxy steps back.", observation: "Foxy moves away from doorway.", phaseProgress: 0.85, confidence: 0.91, matchedExpectedPhase: true }
  ];
  const complete = analyzeVideoEvidence({
    ...base,
    semanticAnalysis: { ...base.semanticAnalysis, phaseEvidence: evidence }
  });
  assert.equal(complete.semantic.verified, true);
  assert.equal(complete.semantic.phaseEvidence.length, 3);

  const wrongTime = analyzeVideoEvidence({
    ...base,
    semanticAnalysis: { ...base.semanticAnalysis, phaseEvidence: evidence.map(item =>
      item.phaseId === "open" ? { ...item, phaseProgress: 0.95 } : item
    ) }
  });
  assert.equal(wrongTime.semantic.verified, false);

  const wrongActor = analyzeVideoEvidence({
    ...base,
    semanticAnalysis: { ...base.semanticAnalysis, phaseEvidence: evidence.map(item =>
      item.phaseId === "react" ? { ...item, actorId: "Bird" } : item
    ) }
  });
  assert.equal(wrongActor.semantic.verified, false);
});

test("video inspector ignores malformed or out-of-range authored phases instead of trusting them", () => {
  const expectations = buildCharacterGroundedActionExpectations([{
    id: "scene-invalid",
    visibleAction: "A character moves.",
    characters: ["Foxy"],
    actionTimeline: { phases: [
      { id: "missing-actor", phase: "action", description: "Moves.", start: 0, end: 1 },
      { id: "backwards", phase: "action", actorId: "Foxy", description: "Moves back.", start: 0.8, end: 0.2 },
      { id: "valid", phase: "action", actorId: "Foxy", description: "Moves forward.", start: 0, end: 1.1 }
    ] }
  }]);
  assert.deepEqual(expectations[0].phases, []);
});
