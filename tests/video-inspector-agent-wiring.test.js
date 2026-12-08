import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("exported film UI exposes the local Video Inspector and honest coverage report", async () => {
  const [app, html] = await Promise.all([
    readFile(new URL("../src/app.js", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8")
  ]);
  assert.match(app, /import \{ buildCharacterGroundedActionExpectations, inspectVideoElement \} from "\.\/video-inspector-agent\.js"/);
  assert.match(app, /import \{ createLocalVideoCaptioner \} from "\.\/local-video-captioner\.js"/);
  assert.match(app, /createLocalVideoCaptioner\(\)/);
  assert.match(app, /localVideoCaptioner\.analyze\(\{ frames, maxFrames: 6, signal \}\)/);
  assert.match(app, /report\.semantic\.observations/);
  assert.match(app, /const expectedActions = buildCharacterGroundedActionExpectations\(sceneMetadata, characterBible\)/);
  assert.match(app, /expectedActions,/);\n  assert.match(app, /персонажи Character Bible/);\n  assert.match(app, /item\.interaction\?\.type/);
  assert.match(app, /report\.semantic\.status === 'unverified'/);
  assert.match(app, /inspectVideoElement\(player, \{/);
  assert.match(app, /decodeAudioData\(mediaBytes\)/);
  assert.match(app, /audioExpected/);
  assert.match(app, /модель описания кадров не подключена/i);
  assert.match(app, /подписи кадров не доказывают выполнение действий/i);
  assert.match(html, /id="inspectFilm"/);
  assert.match(html, /id="loadVideoCaptionModel"/);
  assert.match(html, /Опциональная модель/);
  assert.match(html, /id="videoInspectorReport"/);
  assert.match(html, /id="finalFilmDownload"/);
});
