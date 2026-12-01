import test from 'node:test';
import assert from 'node:assert/strict';
import { buildImageGenerationPrompt, buildMotionGenerationPrompt, buildProductionScene, buildSceneIdentitySeed, sceneHasSavedCharacterImageReference, validateSceneProductionReadiness } from '../src/scene-production.js';

const scene = {
  title: 'The key turns',
  imagePrompt: 'A small orange fox holds a silver key before an ancient gate.',
  motionPrompt: 'The fox slowly turns the key; the gate opens and dust falls.',
  negativePrompt: 'No extra characters, no text, no costume changes.',
  continuityLock: 'Orange fur, blue scarf, silver key stays in the right paw.',
  characters: ['foxy'],
  location: 'Moss-covered stone gate',
  timeOfDay: 'Blue hour',
  camera: 'Medium close-up, slow push-in',
  startState: 'The key is outside the lock.',
  endState: 'The key is turned and the gate is slightly open.'
};
const bible = [{ characterId: 'foxy', visualDescription: 'Small orange fox with white tail tip', clothing: 'Blue scarf', colors: 'Orange and blue', distinctiveFeatures: 'White tail tip' }];

test('image prompt builder includes scene, setting, camera, character bible and negative constraints', () => {
  const prompt = buildImageGenerationPrompt(scene, bible);
  assert.match(prompt, /silver key/);
  assert.match(prompt, /Moss-covered stone gate/);
  assert.match(prompt, /Medium close-up/);
  assert.match(prompt, /Small orange fox/);
  assert.match(prompt, /No extra characters/);
});

test('image prompt explicitly requires every declared scene character to be visible', () => {
  const prompt = buildImageGenerationPrompt({
    imagePrompt: 'A magical forest at dusk.',
    characters: ['Foxy', 'Bluebird']
  });
  assert.match(prompt, /Visible cast: Foxy, Bluebird/);
  assert.match(prompt, /clearly visible, recognizable subject/i);
  assert.match(prompt, /do not omit, replace, or hide them/i);
});

test('image prompt builder adds the selected visual style as explicit art direction', () => {
  const prompt = buildImageGenerationPrompt(scene, bible, { visualStyle: '3D animated' });
  assert.match(prompt, /polished stylized 3D animated feature-film frame/);
  assert.match(prompt, /Keep this style consistent across every scene/);
});

test('unknown visual styles do not add undefined or unsafe prompt text', () => {
  const prompt = buildImageGenerationPrompt(scene, bible, { visualStyle: 'unrecognized-style' });
  assert.doesNotMatch(prompt, /undefined|unrecognized-style/);
});

test('image prompt builder can omit negative text when a provider accepts it separately', () => {
  const prompt = buildImageGenerationPrompt(scene, bible, { includeNegative: false });
  assert.match(prompt, /silver key/);
  assert.doesNotMatch(prompt, /Avoid: No extra characters/);
});
test('motion prompt builder separates temporal action and preserves continuity', () => {
  const prompt = buildMotionGenerationPrompt(scene, bible);
  assert.match(prompt, /slowly turns the key/);
  assert.match(prompt, /Start state/);
  assert.match(prompt, /End state/);
  assert.match(prompt, /Blue scarf/);
  assert.match(prompt, /do not introduce new objects/i);
});

test('motion prompt adds temporal stability and controlled camera constraints', () => {
  const prompt = buildMotionGenerationPrompt({
    visibleAction: 'The fox slowly waves.',
    characters: ['foxy']
  }, bible);
  assert.match(prompt, /temporal coherence/i);
  assert.match(prompt, /avoid flicker, morphing, wobble/i);
  assert.match(prompt, /Keep the camera fixed when no camera movement is specified/i);
  assert.match(prompt, /smoothly/i);
});

test('prompt builders handle missing optional metadata without throwing', () => {
  assert.match(buildImageGenerationPrompt({ imagePrompt: 'A bird lands.' }), /A bird lands/);
  assert.match(buildMotionGenerationPrompt({ visibleAction: 'A bird lands.' }), /A bird lands/);
});

test('readiness validator identifies missing production fields', () => {
  const result = validateSceneProductionReadiness({ title: 'A scene' });
  assert.equal(result.ready, false);
  assert.deepEqual(result.issues.map(issue => issue.code), [
    'missing-image-prompt', 'missing-motion-prompt', 'missing-camera-plan', 'missing-start-state', 'missing-end-state'
  ]);
});

test('readiness validator accepts a complete scene with its character reference', () => {
  assert.deepEqual(validateSceneProductionReadiness(scene, bible), { ready: true, issues: [] });
});

test('readiness blocks an explicit scene cast when the character library is empty', () => {
  const result = validateSceneProductionReadiness(scene, []);
  assert.equal(result.ready, false);
  assert.ok(result.issues.some(issue => issue.code === 'missing-character-reference' && issue.characterId === 'foxy'));
});

test('character reference matching is case-insensitive and includes only characters in the scene', () => {
  const profiles = [
    { characterId: 'Foxy', visualDescription: 'Orange fox', clothing: 'Blue scarf' },
    { characterId: 'Bird', visualDescription: 'Small yellow bird', clothing: 'Red cap' },
    { characterId: 'Villain', visualDescription: 'Dark wolf' }
  ];
  const prompt = buildImageGenerationPrompt({ imagePrompt: 'Two friends meet.', characters: ['foXY', 'BIRD'] }, profiles);
  assert.match(prompt, /Orange fox/);
  assert.match(prompt, /Small yellow bird/);
  assert.doesNotMatch(prompt, /Dark wolf/);
});

test('character prompt references are not duplicated when duplicate profiles are supplied', () => {
  const profile = { characterId: 'Foxy', visualDescription: 'Orange fox' };
  const prompt = buildMotionGenerationPrompt({ visibleAction: 'The fox waves.', characters: ['foxy'] }, [profile, profile]);
  assert.equal(prompt.split('Orange fox').length - 1, 1);
});

test('empty scene character list keeps the existing all-profile fallback', () => {
  const prompt = buildImageGenerationPrompt({ imagePrompt: 'A forest scene.' }, [
    { characterId: 'Foxy', visualDescription: 'Orange fox' },
    { characterId: 'Bird', visualDescription: 'Yellow bird' }
  ]);
  assert.match(prompt, /Orange fox/);
  assert.match(prompt, /Yellow bird/);
});

test('builds a canonical production record and separates image from motion prompts', () => {
  const prepared = buildProductionScene({
    id: 'scene_1', title: 'The key', storyDetail: 'Foxy finds a silver key.',
    visibleAction: 'Foxy lifts the key.', camera: 'Medium close-up',
    characters: ['Foxy'], durationSeconds: 4
  }, [{ characterId: 'Foxy', visualDescription: 'Small orange fox', clothing: 'Blue scarf' }]);
  assert.match(prepared.imagePrompt, /silver key/);
  assert.match(prepared.motionPrompt, /lifts the key/);
  assert.match(prepared.imageGenerationPrompt, /Small orange fox/);
  assert.match(prepared.motionGenerationPrompt, /Blue scarf/);
  assert.equal(prepared.durationSeconds, 4);
  assert.equal(prepared.productionReadiness.ready, false);
  assert.ok(prepared.productionReadiness.issues.some(issue => issue.code === 'missing-start-state'));
});

test('does not invent missing continuity states or accept invalid duration', () => {
  const prepared = buildProductionScene({
    title: 'A scene', visibleAction: 'A bird lands.', camera: 'Wide shot', durationSeconds: 99
  });
  assert.equal(prepared.startState, '');
  assert.equal(prepared.endState, '');
  assert.ok(prepared.productionReadiness.issues.some(issue => issue.code === 'invalid-duration'));
});

test('readiness reports missing character references and dialogue cast mismatch', () => {
  const result = validateSceneProductionReadiness({
    title: 'Dialogue', imagePrompt: 'Two friends talk.', motionPrompt: 'They talk.',
    camera: 'Two-shot', startState: 'They face each other.', endState: 'They smile.',
    characters: ['Foxy', 'Snowball'], dialogue: [{ characterId: 'Villain', text: 'Wait!' }]
  }, [{ characterId: 'Foxy' }]);
  assert.ok(result.issues.some(issue => issue.code === 'missing-character-reference' && issue.characterId === 'Snowball'));
  assert.ok(result.issues.some(issue => issue.code === 'dialogue-speaker-not-in-scene' && issue.characterId === 'Villain'));
});

test('production scene preserves invalid raw duration as a readiness issue after normalization', () => {
  const prepared = buildProductionScene({
    title: 'A scene', visibleAction: 'A bird lands.', camera: 'Wide shot', durationSeconds: 99
  });
  assert.equal(prepared.durationSeconds, 3);
  assert.ok(prepared.productionReadiness.issues.some(issue => issue.code === 'invalid-duration'));
});


test('motion prompt serializes validated character action phases with scene-relative seconds', () => {
  const timelineScene = {
    ...scene,
    storyDetail: 'Foxy notices the key, turns the key, and the gate opens.',
    durationSeconds: 4,
    actionTimeline: {
      schemaVersion: 1,
      phases: [
        { phase: 'preparation', start: 0, end: 0.2, actorId: 'foxy', description: 'Foxy notices and prepares to turn the key.', evidence: 'Foxy notices the key' },
        { phase: 'action', start: 0.2, end: 0.65, actorId: 'foxy', targetId: 'gate lock', description: 'Foxy turns the key in the lock.', evidence: 'turns the key' },
        { phase: 'reaction', start: 0.65, end: 0.82, actorId: 'foxy', description: 'Foxy watches as the gate responds.', evidence: 'the gate opens' },
        { phase: 'result', start: 0.82, end: 1, actorId: 'foxy', description: 'The gate remains open.', evidence: 'the gate opens' }
      ]
    }
  };
  const prompt = buildMotionGenerationPrompt(timelineScene);
  assert.match(prompt, /Character action timeline/);
  assert.match(prompt, /preparation \(0%-20%; 0\.00-0\.80s\)/);
  assert.match(prompt, /action \(20%-65%; 0\.80-2\.60s\)/);
  assert.match(prompt, /reaction/);
  assert.match(prompt, /result/);
});

test('production readiness rejects malformed supplied action timelines', () => {
  const result = validateSceneProductionReadiness({
    ...scene,
    storyDetail: 'Foxy turns the key.',
    actionTimeline: {
      schemaVersion: 1,
      phases: [{ phase: 'reaction', start: 0, end: 1, actorId: 'foxy', description: 'Foxy reacts.', evidence: 'Foxy turns the key.' }]
    }
  });
  assert.equal(result.ready, false);
  assert.ok(result.issues.some(issue => issue.code === 'invalid-action-timeline'));
});


test('image and motion prompts preserve dedicated character identity anchors', () => {
  const detailedProfile = {
    characterId: 'Foxy',
    species: 'Anthropomorphic fox',
    ageRange: 'Young adult',
    visualDescription: 'Small orange fox',
    bodyShape: 'Small and agile',
    hair: 'Short swept-back auburn hair',
    eyeColor: 'Amber',
    silhouette: 'Large ears and bushy tail',
    clothing: 'Blue scarf',
    signatureAccessories: 'Brass pendant',
    distinctiveFeatures: 'White tail tip'
  };
  const promptScene = { imagePrompt: 'Foxy stands by the gate.', visibleAction: 'Foxy waves.', characters: ['Foxy'] };
  const imagePrompt = buildImageGenerationPrompt(promptScene, [detailedProfile]);
  const motionPrompt = buildMotionGenerationPrompt(promptScene, [detailedProfile]);
  for (const detail of ['Anthropomorphic fox', 'Young adult', 'Small and agile', 'Short swept-back auburn hair', 'Amber', 'Large ears and bushy tail', 'Brass pendant']) {
    assert.ok(imagePrompt.includes(detail), `image prompt should include: ${detail}`);
    assert.ok(motionPrompt.includes(detail), `motion prompt should include: ${detail}`);
  }
});

test('motion prompt adds temporal continuity and target-contact constraints for validated timelines', () => {
  const timelineScene = {
    ...scene,
    storyDetail: 'Foxy notices the silver key and turns it in the gate lock.',
    durationSeconds: 4,
    actionTimeline: {
      schemaVersion: 1,
      phases: [
        { phase: 'preparation', start: 0, end: 0.2, actorId: 'foxy', description: 'Foxy reaches toward the key.', evidence: 'Foxy notices the silver key' },
        { phase: 'action', start: 0.2, end: 0.75, actorId: 'foxy', targetId: 'gate lock', description: 'Foxy turns the key in the gate lock.', evidence: 'turns it in the gate lock' },
        { phase: 'result', start: 0.75, end: 1, actorId: 'foxy', description: 'The key remains turned in the lock.', evidence: 'turns it in the gate lock' }
      ]
    }
  };
  const prompt = buildMotionGenerationPrompt(timelineScene, bible);
  assert.match(prompt, /do not teleport, reset the pose/);
  assert.match(prompt, /preserve believable contact, hand\/paw occupancy, and object ownership/);
  assert.match(prompt, /Only the listed actor performs the phase action/);
  assert.match(prompt, /Respect the phase time ranges/);
  assert.match(prompt, /target: gate lock/);
});

test('motion prompt does not add timeline constraints for missing or invalid timelines', () => {
  const legacy = buildMotionGenerationPrompt(scene);
  assert.doesNotMatch(legacy, /Temporal motion constraints/);
  const invalid = buildMotionGenerationPrompt({
    ...scene,
    storyDetail: 'Foxy turns the key.',
    actionTimeline: {
      schemaVersion: 1,
      phases: [{ phase: 'reaction', start: 0, end: 1, actorId: 'foxy', description: 'Foxy reacts.', evidence: 'Foxy turns the key.' }]
    }
  });
  assert.doesNotMatch(invalid, /Temporal motion constraints/);
});


test('production scene exposes a per-character sprite asset plan grounded in the character bible', () => {
  const prepared = buildProductionScene({
    id: 'sprite-scene',
    title: 'Foxy meets Bird',
    storyDetail: 'Foxy waves while Bird watches.',
    visibleAction: 'Foxy waves while Bird watches.',
    imagePrompt: 'Two friends in a forest clearing.',
    motionPrompt: 'Foxy waves while Bird watches.',
    camera: 'Wide two-shot',
    startState: 'Foxy and Bird face each other.',
    endState: 'Foxy lowers a paw.',
    characters: ['Foxy', 'Bird']
  }, [
    { characterId: 'Foxy', species: 'Anthropomorphic fox', visualDescription: 'Small orange fox', clothing: 'Blue scarf' },
    { characterId: 'Bird', species: 'Yellow bird', visualDescription: 'Small round bird', clothing: 'Red cap' }
  ]);
  assert.equal(prepared.characterSpriteAssetPlan.length, 2);
  assert.deepEqual(prepared.characterSpriteAssetPlan.map(asset => asset.characterId), ['Foxy', 'Bird']);
  assert.ok(prepared.characterSpriteAssetPlan.every(asset => asset.status === 'blocked'));
  assert.match(prepared.characterSpriteAssetPlan[0].prompt, /Small orange fox/);
  assert.match(prepared.characterSpriteAssetPlan[1].prompt, /Small round bird/);
  assert.equal(prepared.characterSpriteAssetPlan[0].assetRole, 'character-sprite');
  assert.equal(prepared.characterSpriteAssetPlan[0].transparentBackground, true);
});

test('production scene blocks sprite plans when a cast member lacks a canonical appearance reference', () => {
  const prepared = buildProductionScene({
    id: 'missing-reference-scene',
    title: 'Unknown character',
    imagePrompt: 'A character stands in a room.',
    visibleAction: 'A character waves.',
    motionPrompt: 'A character waves.',
    camera: 'Medium shot',
    startState: 'The character stands.',
    endState: 'The character waves.',
    characters: ['Unknown']
  }, []);
  assert.equal(prepared.characterSpriteAssetPlan.length, 1);
  assert.equal(prepared.characterSpriteAssetPlan[0].status, 'blocked');
  assert.equal(prepared.characterSpriteAssetPlan[0].prompt, '');
  assert.ok(prepared.characterSpriteAssetPlan[0].issues.some(issue => issue.code === 'missing-character-reference'));
});


test('production scene includes a separate environment-only background plan without character data', async () => {
  const prepared = buildProductionScene({
    id: 'background-scene',
    title: 'Foxy enters the garden',
    environmentDescription: 'A stone garden with a fountain and flowering vines.',
    location: 'Palace garden',
    timeOfDay: 'Morning',
    weather: 'Light mist',
    environmentLighting: 'Soft golden light',
    environmentStyle: 'Hand-painted anime background',
    imagePrompt: 'Foxy stands beside the fountain.',
    visibleAction: 'Foxy walks toward the fountain.',
    characters: ['Foxy']
  }, [{ characterId: 'Foxy', visualDescription: 'Small orange fox', clothing: 'Blue scarf' }]);
  assert.equal(prepared.sceneBackgroundPlan.ready, true);
  assert.equal(prepared.sceneBackgroundPlan.assetRole, 'scene-background');
  assert.equal(prepared.sceneBackgroundPlan.compositionStatus, 'unverified');
  assert.match(prepared.sceneBackgroundPlan.prompt, /stone garden/);
  assert.doesNotMatch(prepared.sceneBackgroundPlan.prompt, /Foxy|orange fox|Blue scarf|walks toward/);
  assert.match(prepared.imageGenerationPrompt, /Small orange fox/);
});

test('production scene does not fabricate a background plan from character-aware image prompts', () => {
  const prepared = buildProductionScene({
    id: 'no-background-context',
    title: 'A fox',
    imagePrompt: 'Foxy in a forest.',
    visibleAction: 'Foxy waves.',
    characters: ['Foxy']
  });
  assert.equal(prepared.sceneBackgroundPlan.ready, false);
  assert.equal(prepared.sceneBackgroundPlan.prompt, '');
  assert.equal(prepared.sceneBackgroundPlan.compositionStatus, 'unverified');
});


test('motion prompt timing respects the legacy duration field used by scene export', () => {
  const timelineScene = {
    ...scene,
    storyDetail: 'Foxy notices the key, turns the key, and the gate opens.',
    duration: 8,
    actionTimeline: {
      schemaVersion: 1,
      phases: [
        { phase: 'preparation', start: 0, end: 0.2, actorId: 'foxy', description: 'Foxy notices the key.', evidence: 'Foxy notices the key' },
        { phase: 'action', start: 0.2, end: 0.65, actorId: 'foxy', description: 'Foxy turns the key.', evidence: 'turns the key' },
        { phase: 'reaction', start: 0.65, end: 0.82, actorId: 'foxy', description: 'Foxy watches the gate.', evidence: 'the gate opens' },
        { phase: 'result', start: 0.82, end: 1, actorId: 'foxy', description: 'The gate remains open.', evidence: 'the gate opens' }
      ]
    }
  };
  const prompt = buildMotionGenerationPrompt(timelineScene);
  assert.match(prompt, /preparation \(0%-20%; 0\.00-1\.60s\)/);
  assert.match(prompt, /action \(20%-65%; 1\.60-5\.20s\)/);
});

test('motion prompt treats the supplied scene image as the visual anchor and locks character identity across frames', () => {
  const prompt = buildMotionGenerationPrompt(scene, bible);
  assert.match(prompt, /supplied source image as the visual anchor and opening-frame reference/i);
  assert.match(prompt, /same character identities, face and muzzle shape, species, body proportions/i);
  assert.match(prompt, /fur\/skin colors, clothing, accessories/i);
  assert.match(prompt, /Do not redesign, replace, duplicate, merge, or add characters/i);
  assert.match(prompt, /Preserve the source image composition/i);
});


test('detects saved photo references only for characters present in the scene cast', () => {
  const profiles = [
    { characterId: 'Foxy', referenceImageAssetId: 'refimg_foxy123' },
    { characterId: 'Bird', referenceImageAssetId: 'refimg_bird123' },
    { characterId: 'Wolf', referenceImageAssetId: '' }
  ];
  assert.equal(sceneHasSavedCharacterImageReference({ characters: ['foxy'] }, profiles), true);
  assert.equal(sceneHasSavedCharacterImageReference({ characters: ['Bird'] }, profiles), true);
  assert.equal(sceneHasSavedCharacterImageReference({ characters: ['Wolf'] }, profiles), false);
  assert.equal(sceneHasSavedCharacterImageReference({ characters: [] }, profiles), false);
});

test('uses all saved photo references only when a legacy scene has no explicit cast', () => {
  assert.equal(sceneHasSavedCharacterImageReference({ imagePrompt: 'A forest' }, [
    { characterId: 'Foxy', referenceImageAssetId: 'refimg_foxy123' }
  ]), true);
  assert.equal(sceneHasSavedCharacterImageReference({ characters: [] }, [
    { characterId: 'Foxy', referenceImageAssetId: 'refimg_foxy123' }
  ]), false);
});

test('uses a stable scene-image seed for the same character identity and style across different actions', () => {
  const first = buildSceneIdentitySeed({ characters: ['foxy'], visibleAction: 'Foxy waves.', location: 'Forest' }, bible, '3D animated');
  const second = buildSceneIdentitySeed({ characters: ['FOXY'], visibleAction: 'Foxy runs.', location: 'Castle' }, bible, '3D animated');
  assert.equal(first, second);
  assert.ok(Number.isInteger(first) && first >= 0 && first <= 0xffffffff);
});

test('changes the scene-image seed when the canonical character design or visual style changes', () => {
  const original = buildSceneIdentitySeed(scene, bible, '3D animated');
  const redesigned = buildSceneIdentitySeed(scene, [{ ...bible[0], clothing: 'Green coat' }], '3D animated');
  const restyled = buildSceneIdentitySeed(scene, bible, 'Watercolor');
  assert.notEqual(original, redesigned);
  assert.notEqual(original, restyled);
});

test('does not force a seed when a scene has no saved character identity', () => {
  assert.equal(buildSceneIdentitySeed({ characters: ['unknown'] }, []), undefined);
});


test('motion provider prompt receives validated timed action substeps in exact order', () => {
  const source = 'The officer enters the building, hears screams, draws his pistol, and advances quietly.';
  const sceneWithSteps = {
    ...scene,
    durationSeconds: 8,
    characters: ['Officer'],
    characterCastProvided: true,
    storyDetail: source,
    motionPrompt: 'Follow the officer through the scene.',
    actionTimeline: {
      schemaVersion: 1,
      phases: [{
        phase: 'action', start: 0, end: 1, actorId: 'Officer',
        description: source, evidence: source,
        steps: [
          { intent: 'enter_location', motionCue: 'walk', start: 0, end: 0.25, actorId: 'Officer', description: 'Enter the building', evidence: 'enters the building' },
          { intent: 'hear_sound', motionCue: 'turn', start: 0.25, end: 0.5, actorId: 'Officer', description: 'React to screams', evidence: 'hears screams' },
          { intent: 'draw_weapon', motionCue: 'turn', start: 0.5, end: 0.75, actorId: 'Officer', description: 'Draw the pistol', evidence: 'draws his pistol' },
          { intent: 'stealth_advance', motionCue: 'walk', start: 0.75, end: 1, actorId: 'Officer', description: 'Advance quietly', evidence: 'advances quietly' }
        ]
      }]
    }
  };
  const prompt = buildMotionGenerationPrompt(sceneWithSteps, bible);
  assert.match(prompt, /enter_location/);
  assert.match(prompt, /hear_sound/);
  assert.match(prompt, /draw_weapon/);
  assert.match(prompt, /stealth_advance/);
  assert.ok(prompt.indexOf('enter_location') < prompt.indexOf('hear_sound'));
  assert.ok(prompt.indexOf('hear_sound') < prompt.indexOf('draw_weapon'));
  assert.ok(prompt.indexOf('draw_weapon') < prompt.indexOf('stealth_advance'));
  assert.match(prompt, /0\.00-2\.00s/);
  assert.match(prompt, /6\.00-8\.00s/);
});

test('legacy comma-separated casts restrict character bible details to the scene', () => {
  const profiles = [
    { characterId: 'Fox', visualDescription: 'Orange fox with a blue scarf' },
    { characterId: 'Bird', visualDescription: 'Small yellow bird' },
    { characterId: 'Villain', visualDescription: 'Dark grey wolf' }
  ];
  const prompt = buildImageGenerationPrompt({
    imagePrompt: 'Two friends meet.',
    characters: 'Fox, Bird'
  }, profiles);
  assert.match(prompt, /Visible cast: Fox, Bird/);
  assert.match(prompt, /Orange fox with a blue scarf/);
  assert.match(prompt, /Small yellow bird/);
  assert.doesNotMatch(prompt, /Dark grey wolf/);
});

test('saved character image matching respects a legacy comma-separated scene cast', () => {
  const profiles = [
    { characterId: 'Fox', referenceImageAssetId: 'fox-image' },
    { characterId: 'Villain', referenceImageAssetId: 'villain-image' }
  ];
  assert.equal(sceneHasSavedCharacterImageReference({ characters: 'Fox, Bird' }, profiles), true);
  assert.equal(sceneHasSavedCharacterImageReference({ characters: 'Bird, Other' }, profiles), false);
});

test('production readiness validates legacy string casts and dialogue speakers', () => {
  const result = validateSceneProductionReadiness({
    title: 'Legacy cast scene',
    imagePrompt: 'A fox and bird meet.',
    motionPrompt: 'The fox waves to the bird.',
    camera: 'Medium two-shot',
    startState: 'The fox and bird face each other.',
    endState: 'They wave.',
    characters: 'Foxy, Bird',
    dialogue: [{ characterId: 'Villain', text: 'Stop!' }]
  }, [{ characterId: 'Foxy' }]);
  assert.ok(result.issues.some(issue => issue.code === 'missing-character-reference' && issue.characterId === 'Bird'));
  assert.ok(result.issues.some(issue => issue.code === 'dialogue-speaker-not-in-scene' && issue.characterId === 'Villain'));
});
