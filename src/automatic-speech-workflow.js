import { normalizeSceneCast } from './scene-cast.js';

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

function hasDialogue(scene, language = null) {
  const lines = normalizeDialogueLines(scene);
  if (!lines.length) return false;
  const expectedLanguage = clean(language).toLowerCase();
  if (!expectedLanguage) return true;
  const sourceLines = Array.isArray(scene?.dialogue) ? scene.dialogue : [];
  return !sourceLines.some(line => clean(line?.text)
    && clean(line?.language)
    && clean(line.language).toLowerCase() !== expectedLanguage);
}

export function voiceArtifactsMatchDialogue(scene, language = null) {
  const dialogue = normalizeDialogueLines(scene);
  const sourceLines = Array.isArray(scene?.dialogue) ? scene.dialogue : [];
  const expectedLanguage = clean(language).toLowerCase();
  if (expectedLanguage && sourceLines.some(line => clean(line?.text)
      && clean(line?.language)
      && clean(line.language).toLowerCase() !== expectedLanguage)) return false;
  const cues = Array.isArray(scene?.voiceCues) ? scene.voiceCues : [];
  if (!dialogue.length || cues.length !== dialogue.length) return false;
  return dialogue.every((line, index) => {
    const cue = cues[index];
    const cueSpeaker = clean(cue?.characterId || cue?.characterName) || 'Narrator';
    return clean(cue?.text) === line.text
      && cueSpeaker === line.characterId
      && (!expectedLanguage || clean(cue?.language).toLowerCase() === expectedLanguage)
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
  const explicitNoDialogueRequest = /(?:\b(?:no|without|avoid|skip|omit|don't add|do not add)\s+(?:(?:any|spoken|character|extra)\s+)*(?:dialogue|dialogs?|speech|spoken\s+lines?|conversation|conversations|talking)\b|\b(?:silent|wordless|mute)\s+(?:cartoon|film|movie|animation)\b|без\s+(?:(?:любых|устных|персонажных)\s+)*(?:диалог(?:а|ов)?|реплик|речи|разговор(?:ов)?|слов)|не\s+(?:добавляй|добавлять|создавай|создавать)\s+(?:никаких\s+)?(?:диалог(?:ов|и)?|реплик|речи|разговор(?:ов)?|слов)|без\s+(?:діалог(?:ів|у)?|реплік|мовлення|розмов|слів)|не\s+(?:додавай|додавати|створюй|створювати)\s+(?:жодних\s+)?(?:діалог(?:ів|и)?|реплік|мовлення|розмов|слів)|sin\s+(?:di[aá]logos?|habla|palabras)|\b(?:pel[ií]cula|animaci[oó]n)\s+muda)/iu.test(source);
  // A request to omit voice-over/narration must not silence explicitly requested character dialogue.
  const explicitNoNarrationRequest = /(?:\b(?:no|without|avoid|skip|omit|don't add|do not add|disable|mute|muted)\s+(?:(?:any|character|spoken)\s+)*(?:voice(?:[\s-]?over)|narration)\b)/iu.test(source);
  const explicitNoVoiceRequest = /(?:\b(?:no|without|avoid|skip|omit|don't add|do not add|disable|mute|muted)\s+(?:(?:any|character|spoken)\s+)*voice(?![\s-]?over)s?\b|без\s+(?:(?:голосової|голосового)\s+)?(?:озвуч(?:ки|ення|ування)|голос(?:а|у|ов|и|ів)?)|не\s+(?:додавай|додавати|створюй|створювати)\s+(?:озвуч(?:ку|ення)|голос(?:а|у|ов|и|ів)?)|sin\s+(?:voz|voces|locuci[oó]n))/iu.test(source);
  // Remove negative instructions before looking for positive speech keywords;
  // otherwise phrases such as "no dialogue" are mistaken for a request to add it.
  const speechSource = source
    .replace(/\bspeech\s+bubbles?\b/giu, '')
    .replace(/\b(?:no|without|avoid|skip|omit|don't add|do not add)\b[^.!?;]{0,70}\b(?:dialogue|dialogs?|speech|spoken\s+lines?|conversation|conversations|talking)\b/giu, '')
    .replace(/\b(?:no|without|avoid|skip|omit|don't add|do not add|disable|mute|muted)\b[^.!?;]{0,70}\b(?:voice(?:[\s-]?over)?s?|narration)\b/giu, '')
    .replace(/без\s+[^.!?;]{0,70}(?:диалог(?:а|ов)?|реплик|речи|разговор(?:ов)?|слов|діалог(?:ів|у)?|мовлення|розмов|слів|озвуч(?:ки|ення|ування)|голос(?:а|у|ов|и|ів)?|звуку)/giu, '')
    .replace(/sin\s+[^.!?;]{0,70}(?:di[aá]logos?|habla|palabras|voz|voces|locuci[oó]n|sonido)/giu, '');
  const explicitDialogueRequest = /lip.?sync|mouth.?sync|синхрон.{0,12}губ|губ.{0,12}синхрон|dialogue|spoken|speech|voice.?over|narrat|script|talking|speak|реплик|диалог|голос|озвуч|говор|разговор|реч|диктор|закадр|діалог|розмов|мовлен|реплік|dialogo|diálogo|conversacion|conversación|hablar|hablando/iu.test(speechSource);
  const explicitVoiceRequest = /lip.?sync|mouth.?sync|синхрон.{0,12}губ|губ.{0,12}синхрон|voice|spoken|speech|voice.?over|narrat|talking|speak|озвуч|голос|реч|говор|диктор|закадр|звук|озвуч|голос|мовлен|voz|voces|locucion|locución|narracion|narración|hablar|hablando/iu.test(speechSource);
  const list = Array.isArray(scenes) ? scenes : [];
  const hasAssignedCharacters = scene => normalizeSceneCast(scene?.characters).length > 0;
  const automaticCharacterDialogue = !explicitDialogueRequest && !explicitNoDialogueRequest && !explicitNoVoiceRequest && !explicitNoNarrationRequest && list.some(hasAssignedCharacters);
  const storyboardContainsDialogue = list.some(scene => hasDialogue(scene));
  const dialogueLanguageMismatch = !explicitNoDialogueRequest && Boolean(clean(language))
    && list.some(scene => hasDialogue(scene) && !hasDialogue(scene, language));
  const dialogueRequested = !explicitNoDialogueRequest
    && (explicitDialogueRequest || automaticCharacterDialogue || dialogueLanguageMismatch);
  const voiceRequested = !explicitNoDialogueRequest && !explicitNoVoiceRequest
    && (!explicitNoNarrationRequest || explicitVoiceRequest)
    && (explicitVoiceRequest || storyboardContainsDialogue || automaticCharacterDialogue);
  const scenesMissingDialogue = dialogueRequested
    ? list.map((scene, index) => ({ scene, index }))
      .filter(item => !hasDialogue(item.scene, language)
        && (explicitDialogueRequest || hasAssignedCharacters(item.scene) || hasDialogue(item.scene)))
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
