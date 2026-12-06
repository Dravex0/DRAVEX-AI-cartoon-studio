import test from "node:test";
import assert from "node:assert/strict";
import { validateExportTracks, waitForExportVideoReady } from "../src/film-export-readiness.js";

class FakeVideo extends EventTarget {
  constructor() {
    super();
    this.readyState = 0; this.videoWidth = 0; this.videoHeight = 0;
    this.error = null; this.duration = 4; this._currentTime = 0;
  }
  set src(value) { this.source = value; }
  get currentTime() { return this._currentTime; }
  set currentTime(value) {
    this._currentTime = value;
    this.dispatchEvent(new Event("seeked"));
    this.dispatchEvent(new Event("loadeddata"));
  }
  pause() {}
  removeAttribute() {}
  load() {}
  becomeReady() {
    this.readyState = 2; this.videoWidth = 1280; this.videoHeight = 720;
    this.dispatchEvent(new Event("loadeddata"));
  }
}
const makeStream = (video = 1, audio = 0) => ({
  getVideoTracks: () => Array(video).fill({ kind: "video" }),
  getAudioTracks: () => Array(audio).fill({ kind: "audio" })
});
const createOptions = (video, extra = {}) => ({
  createVideoElement: () => video,
  createObjectURL: () => "blob:test",
  revokeObjectURL: () => {},
  timeoutMs: 100,
  ...extra
});

test("requires video and any requested audio tracks", () => {
  assert.deepEqual(validateExportTracks(makeStream(1, 1), { audioRequired: true }), { videoTracks: 1, audioTracks: 1 });
  assert.throws(() => validateExportTracks(makeStream(0, 1)), /no video track/);
  assert.throws(() => validateExportTracks(makeStream(1), { audioRequired: true }), /no audio track/);
});

test("verifies a decoded initial frame and a decoded frame near the end", async () => {
  const video = new FakeVideo(); let revoked = false;
  const pending = waitForExportVideoReady(new Blob(["webm"]), createOptions(video, {
    revokeObjectURL: () => { revoked = true; }
  }));
  video.becomeReady();
  assert.deepEqual(await pending, {
    width: 1280, height: 720, readyState: 2, duration: 4,
    endFrameVerified: true, verifiedEndTime: 3.9
  });
  assert.equal(revoked, true);
});

test("does not block a decodable MediaRecorder WebM when duration is reported as Infinity", async () => {
  const video = new FakeVideo(); video.duration = Infinity;
  const pending = waitForExportVideoReady(new Blob(["webm"]), createOptions(video));
  video.becomeReady();
  const result = await pending;
  assert.equal(result.duration, null);
  assert.equal(result.endFrameVerified, false);
  assert.equal(result.verifiedEndTime, null);
});

test("rejects decode errors and releases the temporary URL", async () => {
  const video = new FakeVideo(); let revoked = false;
  const pending = waitForExportVideoReady(new Blob(["bad"]), createOptions(video, {
    revokeObjectURL: () => { revoked = true; }
  }));
  video.error = { message: "corrupt WebM" }; video.dispatchEvent(new Event("error"));
  await assert.rejects(pending, /corrupt WebM/);
  assert.equal(revoked, true);
});

test("releases the temporary URL when video element creation fails", async () => {
  let revoked = false;
  await assert.rejects(waitForExportVideoReady(new Blob(["webm"]), {
    createVideoElement: () => { throw new Error("video element unavailable"); },
    createObjectURL: () => "blob:test",
    revokeObjectURL: () => { revoked = true; }
  }), /video element unavailable/);
  assert.equal(revoked, true);
});

test("attempts URL release even if player cleanup throws", async () => {
  const video = new FakeVideo(); let revoked = false;
  video.pause = () => { throw new Error("pause failed"); };
  const pending = waitForExportVideoReady(new Blob(["webm"]), createOptions(video, {
    revokeObjectURL: () => { revoked = true; }
  }));
  video.becomeReady();
  assert.equal((await pending).endFrameVerified, true);
  assert.equal(revoked, true);
});

test("can explicitly skip end-frame verification for callers that only need metadata", async () => {
  const video = new FakeVideo();
  const pending = waitForExportVideoReady(new Blob(["webm"]), createOptions(video, { verifyEndFrame: false }));
  video.becomeReady();
  const result = await pending;
  assert.equal(result.endFrameVerified, false);
  assert.equal(result.verifiedEndTime, null);
});

test("rejects empty blobs and invalid options", async () => {
  await assert.rejects(waitForExportVideoReady(new Blob()), /non-empty/);
  await assert.rejects(waitForExportVideoReady(new Blob(["x"]), { timeoutMs: 0 }), /positive finite/);
  await assert.rejects(waitForExportVideoReady(new Blob(["x"]), { verifyEndFrame: "yes" }), /boolean/);
});
