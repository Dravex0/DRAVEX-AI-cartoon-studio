const clean = value => String(value ?? '').trim();
const hashPattern = /^[a-f0-9]{64}$/i;

function normalizeDialogueLines(scene) {
  return (Array.isArray(scene?.dialogue) ? scene.dialogue : [])
    .filter(line => line && typeof line === 'object' && !Array.isArray(line) && clean(line.text))
    .slice(0, 30)
    .map(line => ({
      characterId: clean(line.characterId) || 'Narrator',
      text: clean(line.text)
    }));
}

function hasDialogue(scene) {
  return normalizeDialogueLines(scene).length > 0;
}

export function voiceArtifactsMatchDialogue(scene, language = null) {
  const dialogue = normalizeDialogueLines(scene);
  const cues = Array.isArray(scene?.voiceCues) ? scene.voiceCues : [];
  if (!dialogue.length || cues.length !== dialogue.length) return false;
  return dialogue.every((line, index) => {
    const cue = cues[index];
    const cueSpeaker = clean(cue?.characterId || cue?.characterName) || 'Narrator';
    return clean(cue?.text) === line.text
      && cueSpeaker === line.characterId
      && (!language || clean(cue?.language) === clean(language))
      && hashPattern.test(clean(cue?.audioHash))
      && Number.isFinite(Number(cue?.durationMs))
      && Number(cue.durationMs) > 0;
  });
}

/**
 * Respect explicit speech requests and automatically synthesize any dialogue
 * already present in the storyboard. Legacy lines without a speaker use the
 * same Narrator fallback as the editor and voice-timeline builder.
 */
export function resolveAutomaticSpeechTasks({ request = '', scenes = [], language = null } = {}) {
  const source = clean(request).toLocaleLowerCase();
  const speechSource = source.replace(/\bspeech\s+bubbles?\b/giu, '');
  const explicitDialogueRequest = /lip.?sync|mouth.?sync|синхрон.{0,12}губ|губ.{0,12}синхрон|dialogue|spoken|speech|voice.?over|narrat|script|talking|speak|реплик|диалог|голос|озвуч|говор|разговор|реч|диктор|закадр|діалог|розмов|мовлен|реплік|dialogo|diálogo|conversacion|conversación|hablar|hablando/iu.test(speechSource);
  const explicitVoiceRequest = /lip.?sync|mouth.?sync|синхрон.{0,12}губ|губ.{0,12}синхрон|voice|spoken|speech|voice.?over|narrat|talking|speak|озвуч|голос|реч|говор|диктор|закадр|звук|озвуч|голос|мовлен|voz|voces|locucion|locución|narracion|narración|hablar|hablando/iu.test(speechSource);
  const list = Array.isArray(scenes) ? scenes : [];
  const hasAssignedCharacters = scene => Array.isArray(scene?.characters)
    && scene.characters.some(character => typeof character === 'string' && clean(character));
  const automaticCharacterDialogue = !explicitDialogueRequest && list.some(hasAssignedCharacters);
  const dialogueRequested = explicitDialogueRequest || automaticCharacterDialogue;
  const storyboardContainsDialogue = list.some(hasDialogue);
  const voiceRequested = explicitVoiceRequest || storyboardContainsDialogue || automaticCharacterDialogue;
  const scenesMissingDialogue = dialogueRequested
    ? list.map((scene, index) => ({ scene, index }))
      .filter(item => !hasDialogue(item.scene) && (explicitDialogueRequest || hasAssignedCharacters(item.scene)))
    : [];
  const scenesMissingVoice = voiceRequested
    ? list.map((scene, index) => ({ scene, index }))
      .filter(item => hasDialogue(item.scene) && !voiceArtifactsMatchDialogue(item.scene, language))
      .map(item => ({ sceneId: clean(item.scene?.id), index: item.index }))
      .filter(item => item.sceneId)
    : [];
  return {
    dialogueRequested,
    voiceRequested,
    scenesMissingDialogue,
    scenesMissingVoice
  };
}

/**
 * Speech is an optional production layer: unavailable local models must not
 * prevent storyboard/video rendering. Cancellation remains a hard stop.
 */
export async function runOptionalSpeechPreparation({ requested = false, prepare } = {}) {
  if (!requested) return { status: 'not-requested' };
  if (typeof prepare !== 'function') throw new TypeError('A speech preparation callback is required.');
  try {
    return { status: 'completed', result: await prepare() };
  } catch (error) {
    if (error?.name === 'AbortError') return { status: 'cancelled' };
    return {
      status: 'skipped',
      reason: clean(error?.message) || 'speech-preparation-failed'
    };
  }
}
