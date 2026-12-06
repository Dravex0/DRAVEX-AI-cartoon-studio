const DEFAULT_TIMEOUT_MS = 15000;

export function validateExportTracks(stream, { audioRequired = false } = {}) {
  if (!stream || typeof stream.getVideoTracks !== "function" || typeof stream.getAudioTracks !== "function") {
    throw new TypeError("A composed export MediaStream is required.");
  }
  if (stream.getVideoTracks().length === 0) throw new Error("The export stream has no video track.");
  if (audioRequired && stream.getAudioTracks().length === 0) {
    throw new Error("Audio was requested, but the export stream has no audio track.");
  }
  return { videoTracks: stream.getVideoTracks().length, audioTracks: stream.getAudioTracks().length };
}

async function verifyFinalVideoFrame(video, timeoutMs) {
  const duration = Number(video.duration);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const targetTime = Math.max(0, duration - Math.min(0.1, duration / 10));
  await new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("loadeddata", onProgress);
      video.removeEventListener("error", onError);
    };
    const finish = error => {
      if (settled) return;
      settled = true;
      cleanup();
      error ? reject(error) : resolve();
    };
    const onProgress = () => {
      if (Number(video.readyState) >= 2 &&
          Number(video.videoWidth) > 0 && Number(video.videoHeight) > 0 &&
          Math.abs(Number(video.currentTime) - targetTime) <= 0.25) finish();
    };
    const onSeeked = () => onProgress();
    const onError = () => finish(new Error(video.error?.message || "Exported video failed to decode near its end."));
    timer = setTimeout(() => finish(new Error("Timed out verifying the final exported video frame.")), timeoutMs);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("loadeddata", onProgress);
    video.addEventListener("error", onError);
    try {
      video.currentTime = targetTime;
      onProgress();
    } catch (error) {
      finish(error);
    }
  });
  return { duration, verifiedTime: targetTime };
}

export async function waitForExportVideoReady(blob, {
  createVideoElement = () => document.createElement("video"),
  createObjectURL = value => URL.createObjectURL(value),
  revokeObjectURL = value => URL.revokeObjectURL(value),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  verifyEndFrame = true
} = {}) {
  if (!(blob instanceof Blob) || blob.size === 0) throw new TypeError("A non-empty exported video Blob is required.");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("timeoutMs must be a positive finite number.");
  if (typeof verifyEndFrame !== "boolean") throw new TypeError("verifyEndFrame must be a boolean.");
  const url = createObjectURL(blob);
  let video = null;
  try {
    video = createVideoElement();
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = error => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.removeEventListener("loadeddata", onReady);
        video.removeEventListener("error", onError);
        error ? reject(error) : resolve();
      };
      const onReady = () => {
        if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
          finish(new Error("Exported video has no decodable frame or valid dimensions."));
        } else finish();
      };
      const onError = () => finish(new Error(video.error?.message || "Exported video could not be decoded."));
      const timer = setTimeout(() => finish(new Error("Timed out waiting for the exported video to decode.")), timeoutMs);
      video.addEventListener("loadeddata", onReady);
      video.addEventListener("error", onError);
      video.src = url;
      if (video.readyState >= 2) onReady();
    });
    const endFrame = verifyEndFrame ? await verifyFinalVideoFrame(video, timeoutMs) : null;
    return {
      width: video.videoWidth,
      height: video.videoHeight,
      readyState: video.readyState,
      duration: Number.isFinite(Number(video.duration)) && Number(video.duration) > 0 ? Number(video.duration) : null,
      endFrameVerified: Boolean(endFrame),
      verifiedEndTime: endFrame?.verifiedTime ?? null
    };
  } finally {
    try { video?.pause?.(); } catch {}
    try { video?.removeAttribute?.("src"); } catch {}
    try { video?.load?.(); } catch {}
    try { revokeObjectURL(url); } catch {}
  }
}
