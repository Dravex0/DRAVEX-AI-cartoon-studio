import test from "node:test";
import assert from "node:assert/strict";
import { createLocalVideoCaptioner, LOCAL_VIDEO_CAPTION_MODEL } from "../src/local-video-captioner.js";
import { analyzeVideoEvidence } from "../src/video-inspector-agent.js";

function makeFrame(timestamp, width = 2, height = 2) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = 100; data[index + 1] = 140; data[index + 2] = 180; data[index + 3] = 255;
  }
  return { timestamp, width, height, data };
}

function makeDetailedFrame(timestamp, reverse = false) {
  const frame = makeFrame(timestamp);
  for (let pixel = 0; pixel < 4; pixel += 1) {
    const value = (pixel % 2 === 0) !== reverse ? 60 : 180;
    const offset = pixel * 4;
    frame.data[offset] = value;
    frame.data[offset + 1] = value;
    frame.data[offset + 2] = value;
  }
  return frame;
}

function makeCanvasFactory() {
  const canvases = [];
  const factory = () => {
    const canvas = {
      width: 0,
      height: 0,
      lastImage: null,
      getContext() {
        return {
          createImageData(width, height) {
            return { width, height, data: new Uint8ClampedArray(width * height * 4) };
          },
          putImageData(image) { canvas.lastImage = image; }
        };
      },
      toDataURL(type) {
        assert.equal(type, "image/png");
        return `data:image/png;base64,${canvas.width}x${canvas.height}`;
      }
    };
    canvases.push(canvas);
    return canvas;
  };
  return { factory, canvases };
}

test("local captioner loads only the registered Transformers.js image model", async () => {
  const calls = [];
  const captioner = createLocalVideoCaptioner({
    pipelineFactory: async (...args) => {
      calls.push(args);
      return async () => [{ generated_text: "A small animated character stands near a tree." }];
    },
    canvasFactory: makeCanvasFactory().factory
  });
  const status = await captioner.load();
  assert.equal(status.loaded, true);
  assert.equal(status.modelId, LOCAL_VIDEO_CAPTION_MODEL.id);
  assert.equal(status.backend, "wasm");
  assert.equal(calls[0][0], "image-to-text");
  assert.equal(calls[0][1], "Xenova/vit-gpt2-image-captioning");
  assert.equal(calls[0][2].dtype, "q8");
  await assert.rejects(captioner.load({ backend: "webgpu" }), /different backend/);
  await captioner.dispose();
});

test("local captioner describes evenly spaced sampled frames without claiming verification", async () => {
  const inputs = [];
  const { factory, canvases } = makeCanvasFactory();
  const captioner = createLocalVideoCaptioner({
    canvasFactory: factory,
    maxDimension: 128,
    pipelineFactory: async () => async input => {
      inputs.push(input);
      return [{ generated_text: `  Frame   observation\n${inputs.length}  ` }];
    }
  });
  await captioner.load();
  const progress = [];
  const result = await captioner.analyze({
    frames: Array.from({ length: 10 }, (_, index) => makeFrame(index, 640, 360)),
    maxFrames: 3,
    onProgress: value => progress.push(value)
  });
  assert.equal(result.status, "observed");
  assert.equal(result.verified, false);
  assert.equal(result.localInference, true);
  assert.equal(result.remoteInference, false);
  assert.deepEqual(result.observations.map(item => item.timestamp), [0, 5, 9]);
  assert.equal(result.observationCount, 3);
  assert.deepEqual(result.observations.map(item => item.caption), [
    "Frame observation 1", "Frame observation 2", "Frame observation 3"
  ]);
  assert.deepEqual(inputs, [
    "data:image/png;base64,128x72",
    "data:image/png;base64,128x72",
    "data:image/png;base64,128x72"
  ]);
  assert.equal(canvases.length, 3);
  assert.equal(canvases[0].lastImage.width, 128);
  assert.equal(progress[2].percent, 100);
  await captioner.dispose();
});

test("local captioner rejects malformed frames, invalid sample limits, and empty captions", async () => {
  const captioner = createLocalVideoCaptioner({
    pipelineFactory: async () => async () => [{ generated_text: " " }],
    canvasFactory: makeCanvasFactory().factory
  });
  await captioner.load();
  await assert.rejects(captioner.analyze({ frames: [makeFrame(0)], maxFrames: 13 }), /maxFrames/);
  await assert.rejects(captioner.analyze({ frames: [{ timestamp: 0, width: 2, height: 2, data: new Uint8Array(2) }] }), /RGBA frame/);
  await assert.rejects(captioner.analyze({ frames: [makeFrame(0)] }), /empty observation/);
  await captioner.dispose();
});

test("local captioner disposes model resources when loading is cancelled", async () => {
  const controller = new AbortController();
  let disposedCount = 0;
  const captioner = createLocalVideoCaptioner({
    pipelineFactory: async () => {
      const pipe = async () => [{ generated_text: "unused" }];
      pipe.dispose = async () => { disposedCount += 1; };
      controller.abort();
      return pipe;
    },
    canvasFactory: makeCanvasFactory().factory
  });
  await assert.rejects(captioner.load({ signal: controller.signal }), { name: "AbortError" });
  assert.equal(disposedCount, 1);
  assert.equal(captioner.status.loaded, false);
  await captioner.dispose();
});

test("local captioner honors cancellation before inference and after model output", async () => {
  const controller = new AbortController();
  const captioner = createLocalVideoCaptioner({
    canvasFactory: makeCanvasFactory().factory,
    pipelineFactory: async () => async () => {
      controller.abort();
      return [{ generated_text: "A character is walking." }];
    }
  });
  await captioner.load();
  await assert.rejects(captioner.analyze({ frames: [makeFrame(0)], signal: controller.signal }), { name: "AbortError" });
  await captioner.dispose();
});

test("inspector reports local captions as observations, never verified action understanding", () => {
  const report = analyzeVideoEvidence({
    frames: [makeDetailedFrame(0), makeDetailedFrame(1, true)],
    semanticAnalysis: {
      status: "observed",
      verified: false,
      modelId: LOCAL_VIDEO_CAPTION_MODEL.id,
      backend: "wasm",
      localInference: true,
      remoteInference: false,
      observations: [
        { timestamp: 0, caption: "A cartoon character near a tree." },
        { timestamp: 1, caption: "The character raises one arm." }
      ]
    }
  });
  assert.equal(report.semantic.status, "observed");
  assert.equal(report.semantic.verified, false);
  assert.equal(report.semantic.observationCount, 2);
  assert.equal(report.evidenceComplete, false);
  assert.equal(report.status, "incomplete");
});
