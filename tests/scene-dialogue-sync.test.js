import test from "node:test";
import assert from "node:assert/strict";
import { syncSceneDialogueDraft } from "../src/scene-dialogue-sync.js";
import { parseDialogueLines, formatDialogueLines } from "../src/dialogue-lines.js";

const dialogue = [{ characterId: "Foxy", text: "Hello!", language: "en" }];
const cues = [{ cueId: "scene-1:dialogue:1", characterId: "Foxy", text: "Hello!", audioHash: "a".repeat(64), durationMs: 500 }];

test("updates edited dialogue and invalidates voice cues generated for the previous text", () => {
  const scene = { id: "scene-1", dialogue: [{ ...dialogue[0], text: "Hi!" }], voiceCues: cues, voiceTimeline: { tracks: cues } };
  const result = syncSceneDialogueDraft(scene, dialogue);
  assert.deepEqual(result.dialogue, dialogue);
  assert.deepEqual(result.voiceCues, []);
  assert.equal(result.voiceTimeline, null);
  assert.equal(scene.voiceCues.length, 1, "the input scene is not mutated");
});

test("preserves matching voice artifacts when dialogue has not changed", () => {
  const scene = { id: "scene-1", dialogue, voiceCues: cues, voiceTimeline: { tracks: cues } };
  const result = syncSceneDialogueDraft(scene, dialogue);
  assert.equal(result, scene);
  assert.equal(result.voiceCues, cues);
});

test("clearing the dialogue editor clears old dialogue and generated audio", () => {
  const scene = { id: "scene-1", dialogue, voiceCues: cues, voiceTimeline: { tracks: cues } };
  const result = syncSceneDialogueDraft(scene, []);
  assert.deepEqual(result.dialogue, []);
  assert.deepEqual(result.voiceCues, []);
  assert.equal(result.voiceTimeline, null);
});

test("removes orphaned voice artifacts when legacy scene metadata has no dialogue", () => {
  const scene = { id: "legacy-scene", voiceCues: cues, voiceTimeline: { tracks: cues } };
  const result = syncSceneDialogueDraft(scene, []);
  assert.deepEqual(result.dialogue, []);
  assert.deepEqual(result.voiceCues, []);
  assert.equal(result.voiceTimeline, null);
});

test("rejects invalid scene and dialogue inputs", () => {
  assert.throws(() => syncSceneDialogueDraft(null, []), /scene object/);
  assert.throws(() => syncSceneDialogueDraft({ id: "scene-1" }, "Foxy: Hello"), /dialogueLines must be an array/);
});

test("preserves legacy voice artifacts when editor speaker and text are unchanged but language metadata is absent", () => {
  const legacyDialogue = [{ text: "Hello!", characterId: "Foxy" }];
  const scene = {
    id: "legacy-scene",
    dialogue: legacyDialogue,
    voiceCues: cues,
    voiceTimeline: { tracks: cues }
  };
  const editorText = formatDialogueLines(scene.dialogue);
  const parsedEditorText = parseDialogueLines(editorText, "en");
  const result = syncSceneDialogueDraft(scene, parsedEditorText);

  assert.equal(editorText, "Foxy: Hello!");
  assert.deepEqual(parsedEditorText, dialogue);
  assert.equal(result, scene, "adding the parser's language field must not invalidate matching legacy audio");
  assert.equal(result.voiceCues, cues);
  assert.equal(result.voiceTimeline.tracks, cues);
});

test("compares the dialogue editor's visible meaning rather than object key order or surrounding whitespace", () => {
  const legacyDialogue = [{ text: "  Hello!  ", characterId: "Foxy" }];
  const scene = {
    id: "legacy-scene",
    dialogue: legacyDialogue,
    voiceCues: cues,
    voiceTimeline: { tracks: cues }
  };
  const result = syncSceneDialogueDraft(scene, [{ characterId: "Foxy", text: "Hello!", language: "en" }]);
  assert.equal(result, scene);
});

test("maps a legacy line without a speaker to the editor's Narrator fallback without invalidating audio", () => {
  const narratorCue = [{ cueId: "scene-1:narrator", characterId: "Narrator", text: "Hello!", audioHash: "b".repeat(64), durationMs: 500 }];
  const scene = {
    id: "legacy-narrator",
    dialogue: [{ text: "Hello!" }],
    voiceCues: narratorCue,
    voiceTimeline: { tracks: narratorCue }
  };
  const parsed = parseDialogueLines(formatDialogueLines(scene.dialogue), "en");
  assert.deepEqual(parsed, [{ characterId: "Narrator", text: "Hello!", language: "en" }]);
  assert.equal(syncSceneDialogueDraft(scene, parsed), scene);
});
