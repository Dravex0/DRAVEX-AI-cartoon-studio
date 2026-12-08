const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function luminance(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function downsampleFrame(frame, maxDimension) {
  const { width, height, data } = frame || {};
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1 ||
      !data || data.length !== width * height * 4) {
    throw new TypeError("Each inspection frame must contain valid RGBA pixel data.");
  }
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  if (scale === 1) return { ...frame, sourceWidth: width, sourceHeight: height };
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  const reduced = new Uint8ClampedArray(targetWidth * targetHeight * 4);
  for (let y = 0; y < targetHeight; y += 1) {
    const sourceY = Math.min(height - 1, Math.floor((y + 0.5) * height / targetHeight));
    for (let x = 0; x < targetWidth; x += 1) {
      const sourceX = Math.min(width - 1, Math.floor((x + 0.5) * width / targetWidth));
      const sourceOffset = (sourceY * width + sourceX) * 4;
      const targetOffset = (y * targetWidth + x) * 4;
      reduced[targetOffset] = data[sourceOffset];
      reduced[targetOffset + 1] = data[sourceOffset + 1];
      reduced[targetOffset + 2] = data[sourceOffset + 2];
      reduced[targetOffset + 3] = data[sourceOffset + 3];
    }
  }
  return {
    ...frame,
    width: targetWidth,
    height: targetHeight,
    data: reduced,
    sourceWidth: width,
    sourceHeight: height
  };
}


/**
 * Build inspection expectations from the storyboard's explicit scene cast and
 * the saved Character Bible. This is source-grounded metadata, not visual
 * recognition; scenes with no assigned cast intentionally expect no actors.
 */
export function buildCharacterGroundedActionExpectations(scenes = [], characterBible = []) {
  const profiles = Array.isArray(characterBible) ? characterBible : [];
  const profileById = new Map();
  for (const profile of profiles) {
    const id = String(profile?.characterId || '').trim();
    if (id && !profileById.has(id.toLocaleLowerCase())) profileById.set(id.toLocaleLowerCase(), profile);
  }
  return (Array.isArray(scenes) ? scenes : []).slice(0, 50).map((scene, index) => {
    const actors = Array.isArray(scene?.characters)
      ? [...new Set(scene.characters.map(value => String(value || '').trim()).filter(Boolean))].slice(0, 12)
      : [];
    const expectedCharacters = actors.map(actorId => {
      const profile = profileById.get(actorId.toLocaleLowerCase());
      if (!profile) return { characterId: actorId };
      return {
        characterId: actorId,
        species: String(profile.species || '').slice(0, 120),
        visualDescription: String(profile.visualDescription || '').slice(0, 500),
        clothing: String(profile.clothing || '').slice(0, 300),
        distinctiveFeatures: String(profile.distinctiveFeatures || '').slice(0, 300),
        colors: String(profile.colors || '').slice(0, 180)
      };
    });
    const interaction = scene?.interaction && typeof scene.interaction === 'object'
      ? {
          type: String(scene.interaction.type || '').slice(0, 80),
          actorId: String(scene.interaction.actorId || '').slice(0, 120),
          targetId: String(scene.interaction.targetId || '').slice(0, 120),
          evidence: String(scene.interaction.evidence || '').slice(0, 300)
        }
      : null;
    const phases = Array.isArray(scene?.actionTimeline?.phases)
      ? scene.actionTimeline.phases.slice(0, 12).map((phase, phaseIndex) => ({
          phaseId: String(phase?.id || ('phase_' + (phaseIndex + 1))).slice(0, 120),
          phase: String(phase?.phase || 'action').slice(0, 40),
          actorId: String(phase?.actorId || phase?.characterId || '').slice(0, 120),
          action: String(phase?.description || phase?.action || phase?.verb || '').slice(0, 240),
          start: Number.isFinite(phase?.start) ? phase.start : null,
          end: Number.isFinite(phase?.end) ? phase.end : null
        })).filter(phase => phase.action && phase.actorId &&
          Number.isFinite(phase.start) && Number.isFinite(phase.end) &&
          phase.start >= 0 && phase.start < phase.end && phase.end <= 1)
      : [];
    return {
      sceneId: String(scene?.id || ('scene_' + (index + 1))).slice(0, 120),
      sceneIndex: index,
      action: String(scene?.visibleAction || scene?.motionPrompt || scene?.storyDetail || scene?.description || '').trim().slice(0, 500),
      actors,
      expectedCharacters,
      interaction,
      phases,
      camera: String(scene?.camera || '').slice(0, 240)
    };
  }).filter(item => item.action);
}

function inspectFrame(frame) {
  const { width, height, data } = frame || {};
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1 ||
      !data || data.length !== width * height * 4) {
    throw new TypeError("Each inspection frame must contain valid RGBA pixel data.");
  }
  let dark = 0;
  let sum = 0;
  let sumSquares = 0;
  let pixelHash = 2166136261;
  const pixels = width * height;
  for (let offset = 0; offset < data.length; offset += 4) {
    const y = luminance(data[offset], data[offset + 1], data[offset + 2]);
    if (y <= 8) dark += 1;
    sum += y;
    sumSquares += y * y;
  }
  // Hash a uniform 32x32-or-smaller grid so 1080p inspection stays responsive.
  const gridWidth = Math.min(32, width);
  const gridHeight = Math.min(32, height);
  const motionLuminance = new Float32Array(gridWidth * gridHeight);
  for (let gy = 0; gy < gridHeight; gy += 1) {
    const y = Math.min(height - 1, Math.floor((gy + 0.5) * height / gridHeight));
    for (let gx = 0; gx < gridWidth; gx += 1) {
      const x = Math.min(width - 1, Math.floor((gx + 0.5) * width / gridWidth));
      const offset = (y * width + x) * 4;
      motionLuminance[gy * gridWidth + gx] = luminance(data[offset], data[offset + 1], data[offset + 2]) / 255;
      for (let channel = 0; channel < 3; channel += 1) {
        pixelHash ^= data[offset + channel];
        pixelHash = Math.imul(pixelHash, 16777619);
      }
    }
  }
  const mean = sum / pixels;
  return {
    timestamp: Number(frame.timestamp) || 0,
    width,
    height,
    sourceWidth: frame.sourceWidth || width,
    sourceHeight: frame.sourceHeight || height,
    darkPixelRatio: dark / pixels,
    meanLuminance: mean,
    luminanceVariance: Math.max(0, sumSquares / pixels - mean * mean),
    pixelHash: pixelHash >>> 0,
    motionLuminance
  };
}

function normalizeAudioEvidence(audio) {
  if (!audio) return { status: "not-provided" };
  const channels = Array.isArray(audio.channels) ? audio.channels : [];
  if (!channels.length || !Number.isFinite(audio.sampleRate) || audio.sampleRate <= 0) {
    return { status: "invalid-evidence" };
  }
  let sumSquares = 0;
  let peak = 0;
  let samples = 0;
  let silentSamples = 0;
  let clippedSamples = 0;
  for (const channel of channels) {
    if (!channel || typeof channel.length !== "number") continue;
    for (let index = 0; index < channel.length; index += 1) {
      const value = Number(channel[index]);
      if (!Number.isFinite(value)) continue;
      const absolute = Math.abs(value);
      sumSquares += value * value;
      peak = Math.max(peak, absolute);
      if (absolute < 0.001) silentSamples += 1;
      if (absolute >= 0.999) clippedSamples += 1;
      samples += 1;
    }
  }
  if (!samples) return { status: "invalid-evidence" };
  return {
    status: "analyzed",
    sampleRate: audio.sampleRate,
    durationSeconds: Number.isFinite(audio.durationSeconds) ? audio.durationSeconds : null,
    rms: Math.sqrt(sumSquares / samples),
    peak,
    silenceRatio: silentSamples / samples,
    clippingRatio: clippedSamples / samples
  };
}

/**
 * Analyze measured frame/audio evidence. This module never claims semantic
 * character/action recognition unless a real vision adapter supplies it.
 */
export function analyzeVideoEvidence({
  frames = [],
  audio = null,
  expectedDurationSeconds = null,
  expectedSceneCount = null,
  sceneBoundaries = [],
  expectedActions = [],
  semanticAnalysis = null,
  audioExpected = false
} = {}) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new TypeError("At least one decoded frame is required for video inspection.");
  }
  const inspected = frames.map(inspectFrame).sort((a, b) => a.timestamp - b.timestamp);
  const findings = [];
  const first = inspected[0];
  const last = inspected[inspected.length - 1];
  const duration = Math.max(0, last.timestamp - first.timestamp);
  const darkFrames = inspected.filter(frame => frame.darkPixelRatio >= 0.985);
  const lowDetailFrames = inspected.filter(frame => frame.luminanceVariance < 2);
  let frozenPairs = 0;
  let motionDeltaTotal = 0;
  let motionChangedSamples = 0;
  let motionComparisons = 0;
  for (let index = 1; index < inspected.length; index += 1) {
    const previous = inspected[index - 1];
    const current = inspected[index];
    if (current.timestamp > previous.timestamp && current.pixelHash === previous.pixelHash) frozenPairs += 1;
    if (current.timestamp > previous.timestamp && current.motionLuminance.length === previous.motionLuminance.length) {
      for (let sample = 0; sample < current.motionLuminance.length; sample += 1) {
        const delta = Math.abs(current.motionLuminance[sample] - previous.motionLuminance[sample]);
        motionDeltaTotal += delta;
        if (delta >= 0.04) motionChangedSamples += 1;
        motionComparisons += 1;
      }
    }
  }
  const meanPixelChange = motionComparisons ? motionDeltaTotal / motionComparisons : 0;
  const changedPixelRatio = motionComparisons ? motionChangedSamples / motionComparisons : 0;
  const motionStatus = motionComparisons && meanPixelChange < 0.006 && changedPixelRatio < 0.01
    ? "likely-static" : motionComparisons ? "visible-change" : "unavailable";
  if (motionStatus === "likely-static") findings.push({
    code: "very-low-motion", severity: "warning",
    message: "Very little sampled pixel movement was detected; this can be intentional for a static shot and needs visual review."
  });
  if (darkFrames.length) findings.push({
    code: "near-black-frames", severity: "warning", count: darkFrames.length,
    message: "One or more sampled frames are almost entirely black; inspect these timestamps."
  });
  if (lowDetailFrames.length) findings.push({
    code: "low-detail-frames", severity: "warning", count: lowDetailFrames.length,
    message: "One or more sampled frames have very little luminance variation."
  });
  if (frozenPairs) findings.push({
    code: "possibly-frozen-video", severity: "warning", count: frozenPairs,
    message: "Consecutive sampled frames have identical sampled-pixel fingerprints; visual review is required."
  });
  if (Number.isFinite(expectedDurationSeconds) && expectedDurationSeconds > 0 &&
      duration > 0 && Math.abs(duration - expectedDurationSeconds) > Math.max(1, expectedDurationSeconds * 0.15)) {
    findings.push({
      code: "duration-mismatch", severity: "warning",
      expected: expectedDurationSeconds, sampled: duration,
      message: "Sampled frame span differs materially from the expected film duration."
    });
  }
  if (Number.isInteger(expectedSceneCount) && expectedSceneCount > 0 &&
      Array.isArray(sceneBoundaries) && sceneBoundaries.length > 0 &&
      sceneBoundaries.length !== expectedSceneCount) {
    findings.push({
      code: "scene-boundary-count-mismatch", severity: "warning",
      expected: expectedSceneCount, actual: sceneBoundaries.length,
      message: "The supplied scene-boundary evidence does not match the storyboard scene count."
    });
  }
  const audioReport = normalizeAudioEvidence(audio);
  if (audioReport.status === "analyzed") {
    if (audioReport.rms < 0.001) findings.push({
      code: "audio-nearly-silent", severity: "warning",
      message: "The supplied audio samples are effectively silent."
    });
    if (audioReport.clippingRatio > 0.01) findings.push({
      code: "audio-clipping", severity: "warning",
      ratio: audioReport.clippingRatio,
      message: "A significant portion of supplied audio samples is clipped."
    });
  }
  const expectedActionList = Array.isArray(expectedActions)
    ? expectedActions.slice(0, 50).map((item, index) => ({
        sceneId: String(item?.sceneId || `scene_${index + 1}`).slice(0, 120),
        sceneIndex: Number.isInteger(item?.sceneIndex) && item.sceneIndex >= 0 ? item.sceneIndex : index,
        action: String(item?.action || "").trim().slice(0, 500),
        actors: Array.isArray(item?.actors) ? [...new Set(item.actors.map(actor => String(actor || "").trim().slice(0, 120)).filter(Boolean))].slice(0, 12) : [],
        camera: String(item?.camera || "").trim().slice(0, 240),
        expectedCharacters: Array.isArray(item?.expectedCharacters) ? item.expectedCharacters.slice(0, 12).map(profile => ({
          characterId: String(profile?.characterId || "").trim().slice(0, 120),
          species: String(profile?.species || "").slice(0, 120),
          visualDescription: String(profile?.visualDescription || "").slice(0, 500),
          clothing: String(profile?.clothing || "").slice(0, 300),
          distinctiveFeatures: String(profile?.distinctiveFeatures || "").slice(0, 300),
          colors: String(profile?.colors || "").slice(0, 180)
        })) : [],
        interaction: item?.interaction && typeof item.interaction === "object" ? {
          type: String(item.interaction.type || "").slice(0, 80),
          actorId: String(item.interaction.actorId || "").slice(0, 120),
          targetId: String(item.interaction.targetId || "").slice(0, 120),
          evidence: String(item.interaction.evidence || "").slice(0, 300)
        } : null,
        phases: Array.isArray(item?.phases) ? item.phases.slice(0, 12).filter(phase =>
          phase && typeof phase === "object" && !Array.isArray(phase) &&
          typeof phase.phaseId === "string" && phase.phaseId.trim() &&
          typeof phase.actorId === "string" && phase.actorId.trim() &&
          typeof phase.action === "string" && phase.action.trim() &&
          Number.isFinite(phase.start) && Number.isFinite(phase.end) &&
          phase.start >= 0 && phase.start < phase.end && phase.end <= 1
        ).map(phase => ({
          phaseId: phase.phaseId.slice(0, 120),
          phase: String(phase.phase || "action").slice(0, 40),
          actorId: phase.actorId.trim().slice(0, 120),
          action: phase.action.trim().slice(0, 240),
          start: phase.start,
          end: phase.end
        })) : []
      })).filter(item => item.action)
    : [];
  const validObservations = Array.isArray(semanticAnalysis?.observations)
    ? semanticAnalysis.observations.filter(item => item && typeof item.caption === "string" && item.caption.trim())
      .slice(0, 24).map(item => ({
        timestamp: Number.isFinite(Number(item.timestamp)) ? Number(item.timestamp) : null,
        caption: item.caption.trim().slice(0, 500)
      }))
    : [];
  const actionEvidence = Array.isArray(semanticAnalysis?.actionEvidence)
    ? semanticAnalysis.actionEvidence.slice(0, 50).map(item => ({
        sceneId: String(item?.sceneId || "").slice(0, 120),
        actorId: String(item?.actorId || "").trim().slice(0, 120),
        observedAction: String(item?.observedAction || "").trim().slice(0, 500),
        observation: String(item?.observation || "").trim().slice(0, 500),
        timestamp: Number.isFinite(item?.timestamp) ? item.timestamp : null,
        confidence: Number.isFinite(item?.confidence) ? item.confidence : null,
        matchedExpectedAction: item?.matchedExpectedAction === true
      }))
    : [];
  const interactionEvidence = Array.isArray(semanticAnalysis?.interactionEvidence)
    ? semanticAnalysis.interactionEvidence.slice(0, 50).map(item => ({
        sceneId: String(item?.sceneId || "").slice(0, 120),
        actorId: String(item?.actorId || "").trim().slice(0, 120),
        targetId: String(item?.targetId || "").trim().slice(0, 120),
        observedInteraction: String(item?.observedInteraction || "").trim().slice(0, 500),
        observation: String(item?.observation || "").trim().slice(0, 500),
        timestamp: Number.isFinite(item?.timestamp) ? item.timestamp : null,
        confidence: Number.isFinite(item?.confidence) ? item.confidence : null,
        matchedExpectedInteraction: item?.matchedExpectedInteraction === true
      }))
    : [];
  const phaseEvidence = Array.isArray(semanticAnalysis?.phaseEvidence)
    ? semanticAnalysis.phaseEvidence.slice(0, 100).map(item => ({
        sceneId: String(item?.sceneId || "").slice(0, 120),
        phaseId: String(item?.phaseId || "").trim().slice(0, 120),
        actorId: String(item?.actorId || "").trim().slice(0, 120),
        observedAction: String(item?.observedAction || "").trim().slice(0, 500),
        observation: String(item?.observation || "").trim().slice(0, 500),
        phaseProgress: Number.isFinite(item?.phaseProgress) ? item.phaseProgress : null,
        confidence: Number.isFinite(item?.confidence) ? item.confidence : null,
        matchedExpectedPhase: item?.matchedExpectedPhase === true
      }))
    : [];
  const evidenceInFilmRange = evidence => Number.isFinite(evidence.timestamp) &&
    evidence.timestamp >= first.timestamp && evidence.timestamp <= last.timestamp &&
    Number.isFinite(evidence.confidence) && evidence.confidence >= 0.7 && evidence.confidence <= 1 &&
    Boolean(evidence.observation);
  const actionEvidenceComplete = expectedActionList.length > 0 && expectedActionList.every(expected =>
    actionEvidence.some(evidence => evidence.sceneId === expected.sceneId &&
      evidence.matchedExpectedAction && evidenceInFilmRange(evidence) &&
      Boolean(evidence.observedAction) &&
      (!expected.actors.length || expected.actors.some(actor => actor.toLocaleLowerCase() === evidence.actorId.toLocaleLowerCase())))
  );
  const expectedInteractions = expectedActionList.filter(expected => expected.interaction?.type);
  const interactionExpectationsValid = expectedInteractions.every(expected =>
    Boolean(expected.interaction.actorId && expected.interaction.targetId)
  );
  const interactionEvidenceComplete = interactionExpectationsValid && expectedInteractions.every(expected =>
    interactionEvidence.some(evidence => evidence.sceneId === expected.sceneId &&
      evidence.matchedExpectedInteraction &&
      evidence.actorId.toLocaleLowerCase() === expected.interaction.actorId.toLocaleLowerCase() &&
      evidence.targetId.toLocaleLowerCase() === expected.interaction.targetId.toLocaleLowerCase() &&
      evidenceInFilmRange(evidence) && Boolean(evidence.observedInteraction))
  );
  const expectedPhases = expectedActionList.flatMap(expected =>
    expected.phases.map(phase => ({ ...phase, sceneId: expected.sceneId }))
  );
  const phaseEvidenceComplete = expectedPhases.every(expected =>
    phaseEvidence.some(evidence => evidence.sceneId === expected.sceneId &&
      evidence.phaseId === expected.phaseId &&
      evidence.actorId.toLocaleLowerCase() === expected.actorId.toLocaleLowerCase() &&
      evidence.matchedExpectedPhase &&
      Number.isFinite(evidence.phaseProgress) &&
      evidence.phaseProgress >= expected.start && evidence.phaseProgress <= expected.end &&
      Number.isFinite(evidence.confidence) && evidence.confidence >= 0.7 && evidence.confidence <= 1 &&
      Boolean(evidence.observedAction && evidence.observation))
  );
  const semanticVerified = semanticAnalysis?.status === "analyzed" &&
    semanticAnalysis.verified === true && Number.isInteger(semanticAnalysis.checkedActions) &&
    semanticAnalysis.checkedActions >= expectedActionList.length && actionEvidenceComplete &&
    interactionEvidenceComplete && phaseEvidenceComplete;
  const semantic = semanticAnalysis?.status === "observed" && validObservations.length
    ? {
        status: "observed",
        verified: false,
        modelId: String(semanticAnalysis.modelId || "unknown").slice(0, 160),
        backend: String(semanticAnalysis.backend || "unknown").slice(0, 20),
        localInference: semanticAnalysis.localInference === true,
        remoteInference: semanticAnalysis.remoteInference === true,
        observationCount: validObservations.length,
        observations: validObservations,
        message: String(semanticAnalysis.message || "Frame captions are observations only; intended actions and identity remain unverified.").slice(0, 500)
      }
    : semanticAnalysis?.status === "unavailable"
      ? {
          status: "unavailable",
          verified: false,
          message: String(semanticAnalysis.message || "The optional vision model could not analyze the sampled frames.").slice(0, 500)
        }
      : semanticVerified
        ? { ...semanticAnalysis, actionEvidence, interactionEvidence, phaseEvidence }
        : semanticAnalysis?.status === "analyzed"
          ? {
              status: "unverified",
              verified: false,
              checkedActions: Number.isInteger(semanticAnalysis.checkedActions) ? semanticAnalysis.checkedActions : 0,
              actionEvidence,
              interactionEvidence,
              phaseEvidence,
              message: "The vision adapter did not provide complete scene-linked action, interaction, and per-phase evidence at confidence 0.70 or higher for every expected beat."
            }
          : { status: "not-configured", verified: false, message: "Character identity and story-action understanding require a real vision model adapter; they were not inferred from pixel statistics." };
  const hasWarnings = findings.length > 0;
  const evidenceComplete = semantic.verified && (!audioExpected || audioReport.status === "analyzed");
  return {
    agent: "DRAVEX Video Inspector",
    version: 1,
    status: findings.some(item => item.severity === "error") ? "failed" : !evidenceComplete ? "incomplete" : hasWarnings ? "review" : "passed",
    evidenceComplete,
    coverage: {
      sampledFrames: inspected.length,
      firstTimestamp: first.timestamp,
      lastTimestamp: last.timestamp,
      sampledSpanSeconds: duration,
      frameDimensions: { width: first.width, height: first.height },
      sourceFrameDimensions: { width: first.sourceWidth || first.width, height: first.sourceHeight || first.height },
      audio: audioReport.status
    },
    actionExpectations: {
      count: expectedActionList.length,
      items: expectedActionList
    },
    visual: {
      nearBlackFrameCount: darkFrames.length,
      lowDetailFrameCount: lowDetailFrames.length,
      possiblyFrozenPairs: frozenPairs,
      motion: {
        status: motionStatus,
        samplePairs: Math.max(0, inspected.length - 1),
        meanPixelChange: Number(meanPixelChange.toFixed(5)),
        changedPixelRatio: Number(changedPixelRatio.toFixed(4))
      },
      samples: inspected.map(({ pixelHash, motionLuminance, ...sample }) => sample)
    },
    audio: audioReport,
    semantic,
    findings
  };
}

function waitForSeek(video, target, timeoutMs, signal) {
  if (Math.abs(Number(video.currentTime) - target) < 0.025 && video.readyState >= 2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
    };
    const onSeeked = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error(video.error?.message || "Video decode failed during inspection seek.")); };
    const onAbort = () => {
      cleanup();
      const error = new Error("Video inspection was aborted.");
      error.name = "AbortError";
      reject(error);
    };
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => { cleanup(); reject(new Error("Timed out seeking during video inspection.")); }, timeoutMs);
    try { video.currentTime = target; } catch (error) { cleanup(); reject(error); }
  });
}

/**
 * The agent's "hands and eyes": it seeks through a decoded HTMLVideoElement
 * and captures actual RGBA frames. Audio and semantic adapters are explicit
 * inputs; absent adapters are reported as unverified, never simulated.
 */
export async function inspectVideoElement(video, {
  sampleIntervalSeconds = 1,
  maxSamples = 120,
  timeoutMs = 10000,
  signal,
  audioEvidence = null,
  expectedDurationSeconds = null,
  expectedSceneCount = null,
  sceneBoundaries = [],
  expectedActions = [],
  semanticAnalyzer = null,
  audioExpected = false,
  maxFrameDimension = 384,
  captureFrame = element => {
    const canvas = document.createElement("canvas");
    canvas.width = element.videoWidth;
    canvas.height = element.videoHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas 2D context is unavailable for video inspection.");
    context.drawImage(element, 0, 0, canvas.width, canvas.height);
    return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
  }
} = {}) {
  if (!video || typeof video.addEventListener !== "function" || typeof video.removeEventListener !== "function") {
    throw new TypeError("A decoded HTMLVideoElement is required.");
  }
  if (!Number.isFinite(sampleIntervalSeconds) || sampleIntervalSeconds <= 0 ||
      !Number.isInteger(maxSamples) || maxSamples < 2 ||
      !Number.isFinite(timeoutMs) || timeoutMs <= 0 ||
      !Number.isInteger(maxFrameDimension) || maxFrameDimension < 64 || maxFrameDimension > 1024) {
    throw new RangeError("Invalid video inspection sampling options.");
  }
  if (signal?.aborted) {
    const error = new Error("Video inspection was aborted.");
    error.name = "AbortError";
    throw error;
  }
  const duration = Number(video.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("A finite positive video duration is required for full timeline inspection.");
  }
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    throw new Error("Video must have a decoded frame before inspection starts.");
  }
  const originalTime = Number(video.currentTime) || 0;
  const wasPaused = Boolean(video.paused);
  const intervals = Math.min(maxSamples - 1, Math.ceil(duration / sampleIntervalSeconds));
  const frames = [];
  video.pause?.();
  try {
    for (let index = 0; index <= intervals; index += 1) {
      if (signal?.aborted) {
        const error = new Error("Video inspection was aborted.");
        error.name = "AbortError";
        throw error;
      }
      const timestamp = index === intervals ? Math.max(0, duration - 0.05) : Math.min(duration - 0.05, index * duration / intervals);
      await waitForSeek(video, timestamp, timeoutMs, signal);
      const frame = captureFrame(video);
      frames.push(downsampleFrame({ ...frame, timestamp }, maxFrameDimension));
    }
    let semanticAnalysis = null;
    if (typeof semanticAnalyzer === "function") {
      try {
        semanticAnalysis = await semanticAnalyzer({ frames, expectedSceneCount, sceneBoundaries, expectedActions, signal });
      } catch (error) {
        if (error?.name === "AbortError" || signal?.aborted) throw error;
        // Optional semantic analysis must not discard valid frame/audio evidence.
        semanticAnalysis = {
          status: "unavailable",
          verified: false,
          message: String(error?.message || "The optional local vision model failed.").slice(0, 500)
        };
      }
    }
    return analyzeVideoEvidence({
      frames, audio: audioEvidence, expectedDurationSeconds: expectedDurationSeconds ?? duration,
      expectedSceneCount, sceneBoundaries, expectedActions, semanticAnalysis, audioExpected
    });
  } finally {
    // Restore the player's position even when inspection is cancelled; do not
    // reuse an already-aborted signal for cleanup, and preserve playback state.
    try { await waitForSeek(video, Math.min(originalTime, duration - 0.05), timeoutMs); } catch {}
    if (!wasPaused) {
      const playback = video.play?.();
      if (playback && typeof playback.catch === "function") playback.catch(() => {});
    }
  }
}
