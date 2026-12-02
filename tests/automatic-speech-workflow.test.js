import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAutomaticSpeechTasks, runOptionalSpeechPreparation, voiceArtifactsMatchDialogue } from '../src/automatic-speech-workflow.js';
import { findScenesWithMissingVoiceAudio } from '../src/voice-artifact-readiness.js';

const hash = 'a'.repeat(64);

test('does not add dialogue or voice when the prompt does not request speech', () => {
  const result = resolveAutomaticSpeechTasks({
    request: 'A fox runs through a forest at sunrise.',
    scenes: [{ id: 's1' }]
  });
  assert.equal(result.dialogueRequested, false);
  assert.equal(result.voiceRequested, false);
  assert.deepEqual(result.scenesMissingDialogue, []);
  assert.deepEqual(result.scenesMissingVoice, []);
});

test('automatically creates dialogue and requests voices for ordinary stories with assigned characters', () => {
  const scenes = [
    { id: 'fox-scene', characters: ['Fox'], dialogue: [], voiceCues: [] },
    { id: 'bird-scene', characters: ['Bird'], dialogue: [], voiceCues: [] },
    { id: 'establishing-shot', characters: [], dialogue: [], voiceCues: [] }
  ];
  const result = resolveAutomaticSpeechTasks({
    request: 'A fox meets a bird in a quiet forest.',
    scenes,
    language: 'en'
  });
  assert.equal(result.dialogueRequested, true);
  assert.equal(result.voiceRequested, true);
  assert.deepEqual(result.scenesMissingDialogue.map(item => item.scene.id), ['fox-scene', 'bird-scene']);
  assert.deepEqual(result.scenesMissingVoice, []);
});

test('automatically requests voice generation when storyboard scenes already contain dialogue', () => {
  const scenes = [{
    id: 'automatic-voice',
    dialogue: [{ characterId: 'Fox', text: 'Добро пожаловать!' }],
    voiceCues: []
  }];
  const result = resolveAutomaticSpeechTasks({
    request: 'Лисёнок входит в лес на рассвете.',
    scenes,
    language: 'ru'
  });
  assert.equal(result.dialogueRequested, false);
  assert.equal(result.voiceRequested, true);
  assert.deepEqual(result.scenesMissingDialogue, []);
  assert.deepEqual(result.scenesMissingVoice, [{ sceneId: 'automatic-voice', index: 0 }]);
});

test('does not regenerate voice when existing dialogue already has a matching voice artifact', () => {
  const scenes = [{
    id: 'already-spoken',
    dialogue: [{ characterId: 'Fox', text: 'Добро пожаловать!' }],
    voiceCues: [{
      characterId: 'Fox',
      text: 'Добро пожаловать!',
      language: 'ru',
      audioHash: hash,
      durationMs: 850
    }]
  }];
  const result = resolveAutomaticSpeechTasks({
    request: 'Лисёнок входит в лес на рассвете.',
    scenes,
    language: 'ru'
  });
  assert.equal(result.voiceRequested, true);
  assert.deepEqual(result.scenesMissingVoice, []);
});

test('recognizes Russian dialogue and voice requests', () => {
  const result = resolveAutomaticSpeechTasks({
    request: 'Сделай мультфильм с диалогами и озвучкой персонажей.',
    scenes: [{ id: 's1' }]
  });
  assert.equal(result.dialogueRequested, true);
  assert.equal(result.voiceRequested, true);
  assert.equal(result.scenesMissingDialogue.length, 1);
  assert.deepEqual(result.scenesMissingVoice, []);
});

test('preserves existing dialogue and detects only scenes missing voice artifacts', () => {
  const scenes = [
    {
      id: 'ready',
      dialogue: [{ characterId: 'Fox', text: 'Hello' }],
      voiceCues: [{ characterId: 'Fox', text: 'Hello', audioHash: hash, durationMs: 1200 }]
    },
    { id: 'needs-voice', dialogue: [{ characterId: 'Bird', text: 'Hi' }], voiceCues: [] },
    { id: 'needs-dialogue', dialogue: [], voiceCues: [] }
  ];
  const result = resolveAutomaticSpeechTasks({ request: 'Add spoken dialogue and voice audio.', scenes });
  assert.equal(result.scenesMissingDialogue.length, 1);
  assert.equal(result.scenesMissingDialogue[0].scene.id, 'needs-dialogue');
  assert.deepEqual(result.scenesMissingVoice, [{ sceneId: 'needs-voice', index: 1 }]);
});

test('does not accept mismatched, malformed, or incomplete voice cues as complete', () => {
  const scenes = [{
    id: 's1',
    dialogue: [{ characterId: 'Fox', text: 'Hello' }],
    voiceCues: [{ characterId: 'Fox', text: 'Goodbye', audioHash: hash, durationMs: 1200 }]
  }];
  const result = resolveAutomaticSpeechTasks({ request: 'Voice audio please.', scenes });
  assert.deepEqual(result.scenesMissingVoice, [{ sceneId: 's1', index: 0 }]);
});

test('handles invalid scene collections without throwing', () => {
  const result = resolveAutomaticSpeechTasks({ request: 'No dialogue', scenes: null });
  assert.deepEqual(result.scenesMissingDialogue, []);
  assert.deepEqual(result.scenesMissingVoice, []);
});

test('does not mistake speech bubbles or a music soundtrack for spoken voice audio', () => {
  const bubbles = resolveAutomaticSpeechTasks({
    request: 'Create speech bubbles and animated captions for the characters.',
    scenes: [{ id: 's1' }]
  });
  assert.equal(bubbles.dialogueRequested, false);
  assert.equal(bubbles.voiceRequested, false);

  const soundtrack = resolveAutomaticSpeechTasks({
    request: 'Add background music and audio effects to the film.',
    scenes: [{ id: 's1' }]
  });
  assert.equal(soundtrack.dialogueRequested, false);
  assert.equal(soundtrack.voiceRequested, false);
});


test('requires voice artifacts to match the active story language', () => {
  const scenes = [{
    id: 's1',
    dialogue: [{ characterId: 'Fox', text: 'Hello' }],
    voiceCues: [{ characterId: 'Fox', text: 'Hello', language: 'en', audioHash: hash, durationMs: 1200 }]
  }];
  assert.deepEqual(
    resolveAutomaticSpeechTasks({ request: 'Voice audio please.', scenes, language: 'ru' }).scenesMissingVoice,
    [{ sceneId: 's1', index: 0 }]
  );
  assert.deepEqual(
    resolveAutomaticSpeechTasks({ request: 'Voice audio please.', scenes, language: 'en' }).scenesMissingVoice,
    []
  );
});

test('detects voice WAVs evicted from local storage even when draft cues remain', async () => {
  const scenes = [
    {
      id: 'available',
      dialogue: [{ characterId: 'Fox', text: 'Hello' }],
      voiceCues: [{ characterId: 'Fox', text: 'Hello', audioHash: hash, durationMs: 1200 }]
    },
    {
      id: 'evicted',
      dialogue: [{ characterId: 'Bird', text: 'Hi' }],
      voiceCues: [{ characterId: 'Bird', text: 'Hi', audioHash: 'b'.repeat(64), durationMs: 900 }]
    }
  ];
  const storage = {
    async get(audioHash) {
      return audioHash === hash ? {
        audioHash: hash,
        blob: new Blob(['voice'], { type: 'audio/wav' }),
        mimeType: 'audio/wav',
        durationMs: 1200
      } : undefined;
    }
  };
  assert.deepEqual(await findScenesWithMissingVoiceAudio(scenes, storage), [{ sceneId: 'evicted', index: 1 }]);
});

test('does not claim voice storage is healthy when a cue points to an empty blob', async () => {
  const scenes = [{
    id: 'empty',
    dialogue: [{ characterId: 'Fox', text: 'Hello' }],
    voiceCues: [{ characterId: 'Fox', text: 'Hello', audioHash: hash, durationMs: 1200 }]
  }];
  assert.deepEqual(
    await findScenesWithMissingVoiceAudio(scenes, { get: async () => ({ blob: new Blob([]) }) }),
    [{ sceneId: 'empty', index: 0 }]
  );
});


test('recognizes Ukrainian dialogue and voice requests', () => {
  const result = resolveAutomaticSpeechTasks({
    request: 'Створи мультфільм із діалогами та озвученням персонажів.',
    scenes: [{ id: 'ua-scene' }]
  });
  assert.equal(result.dialogueRequested, true);
  assert.equal(result.voiceRequested, true);
  assert.equal(result.scenesMissingDialogue.length, 1);
});

test('recognizes Spanish dialogue and voice requests', () => {
  const result = resolveAutomaticSpeechTasks({
    request: 'Crea un cortometraje con diálogos y voces para los personajes.',
    scenes: [{ id: 'es-scene' }]
  });
  assert.equal(result.dialogueRequested, true);
  assert.equal(result.voiceRequested, true);
  assert.equal(result.scenesMissingDialogue.length, 1);
});


test('treats explicit lip-sync requests as requiring dialogue and voice artifacts', () => {
  for (const request of [
    'Create a cartoon with lip-sync.',
    'Add mouth sync to every character.',
    'Сделай синхронизацию губ персонажей.',
    'Додай синхронізацію губ персонажам.'
  ]) {
    const result = resolveAutomaticSpeechTasks({
      request,
      scenes: [{ id: 'lip-sync-scene' }]
    });
    assert.equal(result.dialogueRequested, true, request);
    assert.equal(result.voiceRequested, true, request);
    assert.equal(result.scenesMissingDialogue.length, 1, request);
    assert.deepEqual(result.scenesMissingVoice, [], request);
  }
});


test('continues the film workflow when optional speech preparation is unavailable', async () => {
  const result = await runOptionalSpeechPreparation({
    requested: true,
    prepare: async () => { throw new Error('local text model is not loaded'); }
  });
  assert.deepEqual(result, { status: 'skipped', reason: 'local text model is not loaded' });
});

test('preserves cancellation as a hard stop for optional speech preparation', async () => {
  const result = await runOptionalSpeechPreparation({
    requested: true,
    prepare: async () => { throw new DOMException('Cancelled', 'AbortError'); }
  });
  assert.equal(result.status, 'cancelled');
});

test('does not invoke speech preparation when dialogue and voice are not requested', async () => {
  let called = false;
  const result = await runOptionalSpeechPreparation({
    requested: false,
    prepare: async () => { called = true; }
  });
  assert.deepEqual(result, { status: 'not-requested' });
  assert.equal(called, false);
});


test('rejects orphaned voice cues when dialogue is absent or has been cleared', () => {
  const cue = { characterId: 'Fox', text: 'Hello', audioHash: hash, durationMs: 1200 };
  assert.equal(voiceArtifactsMatchDialogue({ voiceCues: [cue] }), false);
  assert.equal(voiceArtifactsMatchDialogue({ dialogue: [], voiceCues: [cue] }), false);
  assert.equal(voiceArtifactsMatchDialogue({
    dialogue: [{ characterId: 'Fox', text: 'Hello' }],
    voiceCues: []
  }), false);
});

test('accepts voice cues only when every dialogue line has a matching speaker and text', () => {
  const dialogue = [
    { characterId: 'Fox', text: 'Hello' },
    { characterId: 'Bird', text: 'Hi' }
  ];
  const voiceCues = dialogue.map(line => ({ ...line, audioHash: hash, durationMs: 900 }));
  assert.equal(voiceArtifactsMatchDialogue({ dialogue, voiceCues }), true);
  assert.equal(voiceArtifactsMatchDialogue({
    dialogue,
    voiceCues: [voiceCues[0], { ...voiceCues[1], text: 'Goodbye' }]
  }), false);
});

test('legacy dialogue without a speaker is treated as Narrator and scheduled for voice generation', () => {
  const scenes = [{
    id: 'legacy-narrator',
    dialogue: [{ text: 'Hello!' }],
    voiceCues: []
  }];
  const result = resolveAutomaticSpeechTasks({ request: '', scenes, language: 'en' });
  assert.equal(result.dialogueRequested, false);
  assert.equal(result.voiceRequested, true);
  assert.deepEqual(result.scenesMissingDialogue, []);
  assert.deepEqual(result.scenesMissingVoice, [{ sceneId: 'legacy-narrator', index: 0 }]);
});

test('accepts a matching Narrator voice cue for legacy dialogue without a characterId', () => {
  const scene = {
    dialogue: [{ text: 'Hello!' }],
    voiceCues: [{
      characterName: 'Narrator',
      text: 'Hello!',
      language: 'en',
      audioHash: hash,
      durationMs: 500
    }]
  };
  assert.equal(voiceArtifactsMatchDialogue(scene, 'en'), true);
});

test('ignores blank legacy dialogue rows when matching visible dialogue and voice cues', () => {
  const cue = { characterId: 'Fox', text: 'Hello', language: 'en', audioHash: hash, durationMs: 500 };
  const scene = {
    dialogue: [{ characterId: 'Fox', text: 'Hello' }, { characterId: '', text: '   ' }],
    voiceCues: [cue]
  };
  assert.equal(voiceArtifactsMatchDialogue(scene, 'en'), true);
});


test('recognizes legacy comma-separated scene casts for automatic dialogue and voice planning', () => {
  const scenes = [
    { id: 'legacy-cast', characters: 'Fox, Bird', dialogue: [], voiceCues: [] },
    { id: 'empty-cast', characters: '', dialogue: [], voiceCues: [] }
  ];
  const result = resolveAutomaticSpeechTasks({
    request: 'A fox meets a bird in a quiet forest.',
    scenes,
    language: 'en'
  });
  assert.equal(result.dialogueRequested, true);
  assert.equal(result.voiceRequested, true);
  assert.deepEqual(result.scenesMissingDialogue.map(item => item.scene.id), ['legacy-cast']);
  assert.deepEqual(result.scenesMissingVoice, []);
});


test('regenerates explicitly tagged dialogue when the selected story language changes', () => {
  const scenes = [{
    id: 'translated-scene',
    dialogue: [{ characterId: 'Fox', text: 'Hello there.', language: 'en' }],
    voiceCues: [{ characterId: 'Fox', text: 'Hello there.', language: 'en', audioHash: hash, durationMs: 700 }]
  }];
  const result = resolveAutomaticSpeechTasks({
    request: 'A fox walks through a forest.',
    scenes,
    language: 'ru'
  });
  assert.equal(result.dialogueRequested, true);
  assert.equal(result.voiceRequested, true);
  assert.deepEqual(result.scenesMissingDialogue, [{ scene: scenes[0], index: 0 }]);
  assert.deepEqual(result.scenesMissingVoice, [{ sceneId: 'translated-scene', index: 0 }]);
});

test('preserves legacy dialogue whose language was never recorded', () => {
  const scenes = [{ id: 'legacy-language', dialogue: [{ characterId: 'Fox', text: 'Hello there.' }], voiceCues: [] }];
  const result = resolveAutomaticSpeechTasks({ request: 'A fox walks through a forest.', scenes, language: 'ru' });
  assert.equal(result.dialogueRequested, false);
  assert.equal(result.voiceRequested, true);
  assert.deepEqual(result.scenesMissingDialogue, []);
});

test('requires exported voice cue language to match the active story language', () => {
  const dialogue = [{ characterId: 'Fox', text: 'Hello there.' }];
  const baseCue = { characterId: 'Fox', text: 'Hello there.', audioHash: hash, durationMs: 800 };
  assert.equal(voiceArtifactsMatchDialogue({ dialogue, voiceCues: [baseCue] }, 'en'), false);
  assert.equal(voiceArtifactsMatchDialogue({ dialogue, voiceCues: [{ ...baseCue, language: 'ru' }] }, 'en'), false);
  assert.equal(voiceArtifactsMatchDialogue({ dialogue, voiceCues: [{ ...baseCue, language: 'en' }] }, 'en'), true);
});

test('rejects voice cues when dialogue text is explicitly tagged for another language', () => {
  const cue = { characterId: 'Fox', text: 'Hello there.', language: 'ru', audioHash: hash, durationMs: 800 };
  const scene = {
    dialogue: [{ characterId: 'Fox', text: 'Hello there.', language: 'en' }],
    voiceCues: [cue]
  };
  assert.equal(voiceArtifactsMatchDialogue(scene, 'ru'), false);
  assert.equal(voiceArtifactsMatchDialogue(scene, 'en'), false);
});

test('explicit no-dialogue prompts suppress automatic dialogue and voice for cast scenes', () => {
  const scenes = [{ id: 'silent-scene', characters: ['Fox', 'Bird'], dialogue: [], voiceCues: [] }];
  for (const request of [
    'A fox explores a forest. No dialogue or spoken lines.',
    'A silent cartoon about a fox and a bird.',
    'Создай мультфильм без диалогов и реплик.',
    'Створи мультфільм без діалогів і реплік.',
    'Crea una animación sin diálogos ni palabras.'
  ]) {
    const result = resolveAutomaticSpeechTasks({ request, scenes, language: 'en' });
    assert.equal(result.dialogueRequested, false, request);
    assert.equal(result.voiceRequested, false, request);
    assert.deepEqual(result.scenesMissingDialogue, [], request);
    assert.deepEqual(result.scenesMissingVoice, [], request);
  }
});

test('explicit no-voice prompts can retain requested written dialogue without synthesizing voices', () => {
  const result = resolveAutomaticSpeechTasks({
    request: 'Add short dialogue captions for the fox, but no character voices.',
    scenes: [{ id: 'caption-scene', characters: ['Fox'], dialogue: [], voiceCues: [] }],
    language: 'en'
  });
  assert.equal(result.dialogueRequested, true);
  assert.equal(result.voiceRequested, false);
  assert.deepEqual(result.scenesMissingDialogue.map(item => item.scene.id), ['caption-scene']);
  assert.deepEqual(result.scenesMissingVoice, []);
});

test('negative voice instructions are not mistaken for positive voice requests', () => {
  for (const request of [
    'A fox walks through the forest without character voices.',
    'Лисёнок идёт по лесу без озвучки.',
    'Лисёнок идёт по лесу без голосов.',
    'Лисеня йде лісом без голосів.',
    'Un zorro camina por el bosque sin voces.'
  ]) {
    const result = resolveAutomaticSpeechTasks({
      request,
      scenes: [{ id: 'no-voice-scene', characters: ['Fox'], dialogue: [], voiceCues: [] }],
      language: 'en'
    });
    assert.equal(result.dialogueRequested, false, request);
    assert.equal(result.voiceRequested, false, request);
  }
});

test('does not confuse a request to omit sound effects with a request to omit character voices', () => {
  const result = resolveAutomaticSpeechTasks({
    request: 'Add dialogue and character voices, but no sound effects or background music.',
    scenes: [{ id: 'spoken-scene', characters: ['Fox'], dialogue: [], voiceCues: [] }],
    language: 'en'
  });
  assert.equal(result.dialogueRequested, true);
  assert.equal(result.voiceRequested, true);
});

test('voice-over suppression does not silence explicitly requested character dialogue', () => {
  const result = resolveAutomaticSpeechTasks({
    request: 'A fox and bird meet. No voice-over narration; the characters speak to each other.',
    scenes: [{ id: 'character-dialogue', characters: ['Fox', 'Bird'], dialogue: [], voiceCues: [] }],
    language: 'en'
  });
  assert.equal(result.dialogueRequested, true);
  assert.equal(result.voiceRequested, true);
  assert.deepEqual(result.scenesMissingDialogue.map(item => item.scene.id), ['character-dialogue']);
});

test('disabling voice-over does not suppress existing character dialogue voices', () => {
  const result = resolveAutomaticSpeechTasks({
    request: 'No voice-over narration.',
    scenes: [{
      id: 'existing-character-dialogue',
      dialogue: [{ characterId: 'Fox', text: 'Hello there.' }],
      voiceCues: []
    }],
    language: 'en'
  });
  assert.equal(result.dialogueRequested, false);
  assert.equal(result.voiceRequested, true);
  assert.deepEqual(result.scenesMissingVoice, [{ sceneId: 'existing-character-dialogue', index: 0 }]);
});

test('voice-over-only wording does not itself request speech when no cast or dialogue exists', () => {
  const result = resolveAutomaticSpeechTasks({
    request: 'No voice-over narration.',
    scenes: [{ id: 'silent-scene', characters: [], dialogue: [], voiceCues: [] }],
    language: 'en'
  });
  assert.equal(result.dialogueRequested, false);
  assert.equal(result.voiceRequested, false);
  assert.deepEqual(result.scenesMissingDialogue, []);
  assert.deepEqual(result.scenesMissingVoice, []);
});


test('explicit no-character-voice prompts keep written dialogue but disable previously stored voice artifacts', () => {
  const dialogue = [{ characterId: 'Fox', text: 'Hello there.', language: 'en' }];
  const voiceCues = [{ ...dialogue[0], audioHash: hash, durationMs: 700 }];
  const result = resolveAutomaticSpeechTasks({
    request: 'Keep the written dialogue for the fox, but no character voices.',
    scenes: [{ id: 'caption-only', dialogue, voiceCues }],
    language: 'en'
  });
  assert.equal(result.dialogueRequested, true);
  assert.equal(result.voiceRequested, false);
  assert.deepEqual(result.scenesMissingDialogue, []);
  assert.deepEqual(result.scenesMissingVoice, []);
});
