const DEFAULT_MODEL_ID = "Xenova/vit-gpt2-image-captioning";
const MAX_ANALYSIS_FRAMES = 12;

function abortError() {
  const error = new Error("Local video captioning was cancelled.");
  error.name = "AbortError";
  return error;
}

function assertActive(signal) {
  if (signal?.aborted) throw abortError();
}

async function defaultPipelineFactory(task, modelId, options) {
  const transformers = await import("@huggingface/transformers");
  if (typeof transformers.pipeline !== "function") {
    throw new Error("Transformers.js image-to-text pipeline is unavailable.");
  }
  return transformers.pipeline(task, modelId, options);
}

function safeProgress(callback, info) {
  if (typeof callback !== "function") return;
  try {
    callback({
      status: String(info?.status || "progress").slice(0, 40),
      file: String(info?.file || "").slice(-120),
      loaded: Number.isFinite(info?.loaded) ? info.loaded : null,
      total: Number.isFinite(info?.total) ? info.total : null,
      progress: Number.isFinite(info?.progress) ? Math.max(0, Math.min(1, info.progress)) : null
    });
  } catch { /* UI callbacks must not interrupt model loading. */ }
}

function selectEvenlySpacedFrames(frames, limit) {
  if (frames.length <= limit) return frames.slice();
  if (limit === 1) return [frames[Math.floor((frames.length - 1) / 2)]];
  return Array.from({ length: limit }, (_, index) => {
    const sourceIndex = Math.round(index * (frames.length - 1) / (limit - 1));
    return frames[sourceIndex];
  });
}

function frameToImageDataUrl(frame, canvasFactory, maxDimension) {
  const width = Number(frame?.width);
  const height = Number(frame?.height);
  const data = frame?.data;
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1 ||
      !data || data.length !== width * height * 4) {
    throw new TypeError("Caption input must be a decoded RGBA frame.");
  }
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  const canvas = canvasFactory();
  const context = canvas?.getContext?.("2d", { willReadFrequently: false });
  if (!canvas || !context || typeof context.createImageData !== "function" ||
      typeof context.putImageData !== "function" || typeof canvas.toDataURL !== "function") {
    throw new Error("A canvas with ImageData and PNG support is required for local captioning.");
  }
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const image = context.createImageData(targetWidth, targetHeight);
  for (let y = 0; y < targetHeight; y += 1) {
    const sourceY = Math.min(height - 1, Math.floor((y + 0.5) * height / targetHeight));
    for (let x = 0; x < targetWidth; x += 1) {
      const sourceX = Math.min(width - 1, Math.floor((x + 0.5) * width / targetWidth));
      const sourceOffset = (sourceY * width + sourceX) * 4;
      const targetOffset = (y * targetWidth + x) * 4;
      image.data[targetOffset] = data[sourceOffset];
      image.data[targetOffset + 1] = data[sourceOffset + 1];
      image.data[targetOffset + 2] = data[sourceOffset + 2];
      image.data[targetOffset + 3] = data[sourceOffset + 3];
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

function readCaption(output) {
  const first = Array.isArray(output) ? output[0] : output;
  const value = typeof first?.generated_text === "string"
    ? first.generated_text
    : typeof first?.text === "string" ? first.text : "";
  return value.trim().replace(/\\s+/g, " ").slice(0, 500);
}

/**
 * Optional browser-local image captioner for sparse frames from an exported film.
 * Model weights are downloaded from Hugging Face on first load and cached by
 * Transformers.js; inference receives data URLs made from in-memory pixels.
 * Captions are observations, not proof of character identity or action correctness.
 */
export function createLocalVideoCaptioner({
  pipelineFactory = defaultPipelineFactory,
  canvasFactory = () => document.createElement("canvas"),
  maxDimension = 384
} = {}) {
  if (typeof pipelineFactory !== "function" || typeof canvasFactory !== "function") {
    throw new TypeError("pipelineFactory and canvasFactory must be functions.");
  }
  if (!Number.isInteger(maxDimension) || maxDimension < 64 || maxDimension > 768) {
    throw new RangeError("maxDimension must be an integer from 64 to 768.");
  }
  let pipeline = null;
  let backend = null;
  let loading = null;
  let loadingBackend = null;
  let disposed = false;

  return Object.freeze({
    get status() {
      return {
        loaded: Boolean(pipeline),
        modelId: pipeline ? DEFAULT_MODEL_ID : null,
        backend,
        localInference: true
      };
    },

    async load({ backend: requestedBackend = "wasm", onProgress, signal } = {}) {
      assertActive(signal);
      if (disposed) throw new Error("Local video captioner has been disposed.");
      if (!["wasm", "webgpu"].includes(requestedBackend)) {
        throw new TypeError("Captioner backend must be wasm or webgpu.");
      }
      if (pipeline) {
        if (backend !== requestedBackend) throw new Error("Caption model is already loaded on a different backend.");
        return this.status;
      }
      if (loading) {
        if (loadingBackend !== requestedBackend) throw new Error("A different caption model backend is already loading.");
        return loading;
      }
      loadingBackend = requestedBackend;
      loading = (async () => {
        const options = {
          dtype: requestedBackend === "webgpu" ? "fp16" : "q8",
          progress_callback: info => safeProgress(onProgress, info)
        };
        if (requestedBackend === "webgpu") options.device = "webgpu";
        const nextPipeline = await pipelineFactory("image-to-text", DEFAULT_MODEL_ID, options);
        if (signal?.aborted || disposed) {
          await nextPipeline?.dispose?.();
          assertActive(signal);
          throw new Error("Local video captioner has been disposed.");
        }
        if (typeof nextPipeline !== "function") {
          throw new Error("Transformers.js did not return an image-to-text pipeline.");
        }
        pipeline = nextPipeline;
        backend = requestedBackend;
        return this.status;
      })();
      try {
        return await loading;
      } finally {
        loading = null;
        loadingBackend = null;
      }
    },

    async analyze({ frames, maxFrames = 6, signal, onProgress } = {}) {
      assertActive(signal);
      if (disposed) throw new Error("Local video captioner has been disposed.");
      if (!pipeline) throw new Error("Load the optional local caption model before analyzing frames.");
      if (!Array.isArray(frames) || !frames.length) throw new TypeError("At least one decoded frame is required.");
      if (!Number.isInteger(maxFrames) || maxFrames < 1 || maxFrames > MAX_ANALYSIS_FRAMES) {
        throw new RangeError(`maxFrames must be an integer from 1 to ${MAX_ANALYSIS_FRAMES}.`);
      }
      const selected = selectEvenlySpacedFrames(frames, maxFrames);
      const observations = [];
      for (let index = 0; index < selected.length; index += 1) {
        assertActive(signal);
        const frame = selected[index];
        const image = frameToImageDataUrl(frame, canvasFactory, maxDimension);
        const output = await pipeline(image, { max_new_tokens: 48, num_beams: 2 });
        assertActive(signal);
        const caption = readCaption(output);
        if (!caption) throw new Error(`The caption model returned an empty observation for frame ${index + 1}.`);
        observations.push({
          timestamp: Number.isFinite(Number(frame.timestamp)) ? Number(frame.timestamp) : null,
          caption
        });
        try {
          onProgress?.({ processed: index + 1, total: selected.length, percent: Math.round(((index + 1) / selected.length) * 100) });
        } catch { /* Progress display is optional. */ }
      }
      return {
        status: "observed",
        verified: false,
        modelId: DEFAULT_MODEL_ID,
        backend,
        localInference: true,
        remoteInference: false,
        observationCount: observations.length,
        observations,
        message: "Local image captions were generated. They are observations only and do not verify character identity, interactions, or intended actions."
      };
    },

    async dispose() {
      if (disposed) return;
      disposed = true;
      if (loading) {
        try { await loading; } catch { /* A cancelled/disposed load is expected to reject. */ }
      }
      try { await pipeline?.dispose?.(); } finally {
        pipeline = null;
        backend = null;
        loadingBackend = null;
      }
    }
  });
}

export const LOCAL_VIDEO_CAPTION_MODEL = Object.freeze({
  id: DEFAULT_MODEL_ID,
  task: "image-to-text",
  license: "apache-2.0",
  defaultBackend: "wasm",
  firstLoadRequiresNetwork: true,
  inferenceRunsLocally: true
});
