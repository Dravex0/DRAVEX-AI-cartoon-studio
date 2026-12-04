import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");

test("scene dialogue editor is synchronized before one-click speech planning", () => {
  assert.match(app, /import \{ syncSceneDialogueDraft \} from ["']\.\/scene-dialogue-sync\.js["']/);
  const helperStart = app.indexOf("function persistCurrentSceneDialogueToMetadata");
  const helperEnd = app.indexOf("function isLocalDialogueGenerationReady", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  assert.match(app.slice(helperStart, helperEnd), /syncSceneDialogueDraft\(previous,currentLines\)/);

  const makeFilmStart = app.indexOf("$('makeFilm').addEventListener('click',async()=>{");
  const makeFilmSync = app.indexOf("persistCurrentSceneDialogueToMetadata(storyLanguage());", makeFilmStart);
  const makeFilmPlan = app.indexOf("const speechPlan=resolveAutomaticSpeechTasks(", makeFilmStart);
  assert.ok(makeFilmStart >= 0 && makeFilmSync > makeFilmStart && makeFilmPlan > makeFilmSync,
    "one-click film creation must read the current dialogue editor before deciding whether speech is required");
});

test("direct full-film provider action synchronizes dialogue before planning and refreshes scene snapshots after preparation", () => {
  const handlerStart = app.indexOf("$('generateFullFilmComfy').addEventListener('click',async()=>{");
  const initialSnapshot = app.indexOf("let scenes=titles.map", handlerStart);
  const sync = app.indexOf("persistCurrentSceneDialogueToMetadata(storyLanguage());", handlerStart);
  const plan = app.indexOf("const speechTasks=resolveAutomaticSpeechTasks({request:$('idea').value", handlerStart);
  const preparation = app.indexOf("const speechPreparation=await runOptionalSpeechPreparation(", plan);
  const refreshedSnapshot = app.indexOf("scenes=titles.map", preparation);
  const productionContext = app.indexOf("buildSceneProductionContext(scenes", refreshedSnapshot);
  assert.ok(handlerStart >= 0 && initialSnapshot > handlerStart && sync > initialSnapshot
    && plan > sync && preparation > plan && refreshedSnapshot > preparation
    && productionContext > refreshedSnapshot,
    "the direct provider path must sync dialogue and rebuild its scene snapshot after dialogue/voice preparation");
});

test("standalone WebM export synchronizes dialogue and blocks stale or missing voice tracks", () => {
  const exportStart = app.indexOf("$('export').onclick=()=>{");
  const sync = app.indexOf("persistCurrentSceneDialogueToMetadata(storyLanguage());", exportStart);
  const speechPlan = app.indexOf("const speechPlan=resolveAutomaticSpeechTasks({request:$('idea').value,scenes:sceneMetadata", exportStart);
  const exportCall = app.indexOf("void exportFilm().catch", exportStart);
  assert.ok(exportStart >= 0 && sync > exportStart && speechPlan > sync && exportCall > speechPlan,
    "standalone export must synchronize dialogue and validate voice tracks before recording");
  const handler = app.slice(exportStart, app.indexOf("try{const saved=JSON.parse", exportStart));
  assert.match(handler, /speechPlan\.scenesMissingVoice\.length/);
  assert.match(handler, /после изменения диалогов нет актуальных голосовых дорожек/);
});

test("generated dialogue is not overwritten by the still-empty active editor", () => {
  const attach = app.indexOf("sceneMetadata[resolvedIndex]={...liveMeta,dialogue:generated.lines");
  const conditionalPersist = app.indexOf("if(sceneIndex!==resolvedIndex)persistCurrentSceneDialogueToMetadata(locale);", attach);
  const savedDraft = app.indexOf("const saved=writeLocalStorage('dravex-cartoon-draft'", attach);
  assert.ok(attach >= 0 && conditionalPersist > attach && savedDraft > conditionalPersist,
    "generated dialogue must be retained for the active scene while edits in another active scene are still persisted");
  const between = app.slice(attach, savedDraft);
  assert.equal((between.match(/persistCurrentSceneDialogueToMetadata\(locale\);/g) || []).length, 1);
  assert.match(between, /if\(sceneIndex!==resolvedIndex\)persistCurrentSceneDialogueToMetadata\(locale\);/);
});

test("full-film export rejects orphaned or mismatched voice cues before recording", () => {
  assert.match(app, /voiceArtifactsMatchDialogue \} from ["']\.\/automatic-speech-workflow\.js["']/);
  const exportStart = app.indexOf("async function exportFilm");
  const validation = app.indexOf("voiceArtifactsMatchDialogue(meta,storyLanguage())", exportStart);
  const guardStart = app.lastIndexOf("const inconsistentVoiceScene", validation);
  const capture = app.indexOf("stream=canvas.captureStream(24)", exportStart);
  assert.ok(exportStart >= 0 && validation > guardStart && guardStart > exportStart && capture > validation,
    "voice cue consistency must be checked before opening the recorder stream");
  const guard = app.slice(guardStart, capture);
  assert.ok(guard.includes("return (dialogue.length>0||cues.length>0)&&!voiceArtifactsMatchDialogue(meta,storyLanguage());"));
  assert.match(guard, /voice tracks that do not match its current dialogue/);
});

test("manual scene voice generation synchronizes the active editor and rejects an empty selected scene", () => {
  const voiceStart = app.indexOf("async function generateSceneVoicesForCurrentScene");
  const sync = app.indexOf("persistCurrentSceneDialogueToMetadata(locale);", voiceStart);
  const currentText = app.indexOf("const currentDialogueText=$('sceneDialogue').value;", voiceStart);
  const targetResolution = app.indexOf("resolveUniversalVoiceTargets(step,sceneMetadata,sceneIndex)", voiceStart);
  const emptyGuard = app.indexOf("if(targets.some(target=>!target.dialogue.length))", targetResolution);
  const engine = app.indexOf("const engine=getSceneVoiceEngine();", emptyGuard);
  assert.ok(voiceStart >= 0 && sync > voiceStart && currentText > sync && targetResolution > currentText
    && emptyGuard > targetResolution && engine > emptyGuard,
    "manual voice generation must persist edits, honor an empty editor, and reject a scene with no dialogue before loading audio");
  assert.match(app.slice(emptyGuard, engine), /Add dialogue to the selected scene before generating voices/);
});

test("an empty active dialogue editor is authoritative instead of falling back to stale metadata", () => {
  const helperStart = app.indexOf("function sceneDialogueLinesAt(");
  const helperEnd = app.indexOf("\n}", helperStart);
  const helper = app.slice(helperStart, helperEnd);
  assert.match(helper, /id&&id===currentSceneId\?String\(currentText\?\?'\'\):formatDialogueLines\(meta\.dialogue\)/);
  assert.doesNotMatch(helper, /String\(currentText\|\|''\)\.trim\(\)/);
});


test("legacy comma-separated scene casts reach automatic dialogue generation", () => {
  const handlerStart = app.indexOf("id:'dialogue.generate'");
  const handlerEnd = app.indexOf("id:'voice.generate'", handlerStart);
  assert.ok(handlerStart >= 0 && handlerEnd > handlerStart);
  const handler = app.slice(handlerStart, handlerEnd);
  assert.match(handler, /normalizeSceneCast\(meta\?\.characters\)\.length>0/);
  assert.match(handler, /characters:normalizeSceneCast\(meta\.characters\)/);
});


test("language-mismatched dialogue is routed through local regeneration before voice synthesis", () => {
  const handlerStart = app.indexOf("id:'dialogue.generate'");
  const handlerEnd = app.indexOf("id:'voice.generate'", handlerStart);
  const handler = app.slice(handlerStart, handlerEnd);
  assert.match(handler, /selectScenesMissingDialogue\(\[sceneMetadata\[index\]\],locale\)/);
  assert.match(handler, /selectScenesMissingDialogue\(sceneMetadata,locale\)/);
  const directStart = app.indexOf("$('generateFullFilmComfy').addEventListener('click',async()=>{");
  const directEnd = app.indexOf("$('", directStart + 5);
  const direct = app.slice(directStart, directStart + 9000);
  assert.match(direct, /selectScenesMissingDialogue\(sceneMetadata,storyLanguage\(\)\)/);
});

test("legacy comma-separated scene casts use the same normalization before and after asynchronous dialogue generation", () => {
  const handlerStart = app.indexOf("id:'dialogue.generate'");
  const handlerEnd = app.indexOf("id:'voice.generate'", handlerStart);
  assert.ok(handlerStart >= 0 && handlerEnd > handlerStart);
  const handler = app.slice(handlerStart, handlerEnd);
  assert.ok(handler.includes("characters:normalizeSceneCast(meta.characters)"));
  assert.ok(handler.includes("characters:normalizeSceneCast(liveMeta.characters)"));
  assert.ok(!handler.includes("characters:Array.isArray(liveMeta.characters)?liveMeta.characters:[]"));
});

test("universal film composition synchronizes the active dialogue editor before WebM export", () => {
  const capabilityStart = app.indexOf("universalCapabilityRegistry.register(createUniversalFilmCompositionCapability({");
  const composeStart = app.indexOf("composeFilm:async(", capabilityStart);
  const sync = app.indexOf("persistCurrentSceneDialogueToMetadata(storyLanguage());", composeStart);
  const exportCall = app.indexOf("const result=await exportFilm({signal,requireAllVideos:true", composeStart);
  assert.ok(capabilityStart >= 0 && composeStart > capabilityStart && sync > composeStart && exportCall > sync,
    "the universal film-composition entry point must synchronize the visible dialogue before exporting");
});

test("Apply Scene uses semantic dialogue comparison so formatting-only edits preserve matching voice artifacts", () => {
  const start = app.indexOf("$('applyScene').onclick=()=>{");
  const end = app.indexOf("$('addScene').onclick=()=>{", start);
  assert.ok(start >= 0 && end > start);
  const handler = app.slice(start, end);
  assert.ok(handler.includes("const dialogueScene=syncSceneDialogueDraft(sceneMetadata[sceneIndex]||{},parseDialogueLines($('sceneDialogue').value,storyLanguage()));"));
  assert.ok(handler.includes("...dialogueScene,title,description,characters"));
  assert.ok(!handler.includes("dialogueChanged=previousDialogue!==nextDialogue"));
});

test("direct full-film generation re-synchronizes dialogue after scene rendering and before final export", () => {
  const start = app.indexOf("$('generateFullFilmComfy').addEventListener('click',async()=>{");
  const end = app.indexOf("$('play').onclick=()=>", start);
  assert.ok(start >= 0 && end > start);
  const handler = app.slice(start, end);
  const finalExport = handler.indexOf("const exportResult=await exportFilm({signal:controller.signal,requireAllVideos:true,download:true});");
  const finalSync = handler.lastIndexOf("persistCurrentSceneDialogueToMetadata(storyLanguage());", finalExport);
  assert.ok(finalSync > handler.indexOf("const report=await generateStoryboardVideos(") && finalExport > finalSync,
    "dialogue edits made while scene videos render must be synchronized before the final WebM export");
});


test("full-film export omits stale voice artifacts when the current prompt explicitly disables character voices", () => {
  const exportStart = app.indexOf("async function exportFilm");
  const exportEnd = app.indexOf("$('export').onclick=()=>{", exportStart);
  assert.ok(exportStart >= 0 && exportEnd > exportStart);
  const handler = app.slice(exportStart, exportEnd);
  assert.match(handler, /const speechPlan=resolveAutomaticSpeechTasks\(\{request:\$\('idea'\)\.value,scenes:sceneMetadata,language:storyLanguage\(\)\}\)/);
  assert.match(handler, /const includeVoiceTracks=speechPlan\.voiceRequested/);
  assert.match(handler, /includeVoiceTracks\?meta:\{\.\.\.meta,voiceCues:\[\],voiceTimeline:null\}/);
  assert.match(handler, /includeVoiceTracks\?timeline\.segments\.find/);
  assert.match(handler, /includeVoiceTracks&&Array\.isArray\(meta\.voiceCues\)/);
  assert.match(handler, /exportSceneMetadata=\(\)=>timeline\.segments\.map\(segment=>\{const meta=sceneMetadata\[segment\.sceneIndex\]\|\|\{\};return includeVoiceTracks\?meta:/);
});


test("scene voice preview respects explicit no-voice intent and validates cues before loading WAVs", () => {
  const previewStart = app.indexOf("async function startSceneVoicePreview");
  const previewEnd = app.indexOf("async function renderSceneVoiceAudio", previewStart);
  assert.ok(previewStart >= 0 && previewEnd > previewStart);
  const preview = app.slice(previewStart, previewEnd);
  const speechPlan = preview.indexOf("resolveAutomaticSpeechTasks({request:$('idea').value,scenes:sceneMetadata,language:storyLanguage()})");
  const cueValidation = preview.indexOf("voiceArtifactsMatchDialogue(meta,storyLanguage())", speechPlan);
  const storageRead = preview.indexOf("sceneVoiceStorage.get(cue.audioHash)", cueValidation);
  assert.ok(previewStart >= 0 && previewEnd > previewStart
    && speechPlan >= 0 && cueValidation > speechPlan && storageRead > cueValidation,
    "preview must honor the current prompt and validate dialogue/audio before reading stored WAVs");
  assert.match(preview, /if\(!speechPlan\.voiceRequested\|\|!voiceArtifactsMatchDialogue\(meta,storyLanguage\(\)\)\|\|!cues\.length\)return;/);
});
