const clean = value => String(value ?? "").trim();

function comparableDialogue(lines) {
  return lines
    .filter(line => line && typeof line === "object" && !Array.isArray(line) && clean(line.text))
    .slice(0, 30)
    .map(line => ({
      characterId: clean(line.characterId) || "Narrator",
      text: clean(line.text)
    }));
}

/**
 * Synchronize the editable scene-dialogue field with storyboard metadata.
 * Compare the visible editor meaning (speaker + text), not object key order or
 * optional legacy language metadata. The speech planner separately validates
 * each voice cue against the active story language.
 */
export function syncSceneDialogueDraft(scene, dialogueLines) {
  if (!scene || typeof scene !== "object" || Array.isArray(scene)) {
    throw new TypeError("A scene object is required.");
  }
  if (!Array.isArray(dialogueLines)) {
    throw new TypeError("dialogueLines must be an array.");
  }

  const previousLines = Array.isArray(scene.dialogue) ? scene.dialogue : [];
  const previousComparable = comparableDialogue(previousLines);
  const nextComparable = comparableDialogue(dialogueLines);
  const dialogueChanged = JSON.stringify(previousComparable) !== JSON.stringify(nextComparable);
  const hasVoiceCues = Array.isArray(scene.voiceCues) && scene.voiceCues.length > 0;
  const hasVoiceTimeline = scene.voiceTimeline != null;
  const orphanedVoice = nextComparable.length === 0 && (hasVoiceCues || hasVoiceTimeline);

  if (!dialogueChanged && !orphanedVoice) return scene;

  return {
    ...scene,
    dialogue: dialogueLines,
    voiceCues: [],
    voiceTimeline: null
  };
}
