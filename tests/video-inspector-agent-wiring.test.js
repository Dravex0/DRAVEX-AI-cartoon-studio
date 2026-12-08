import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("exported film UI exposes the local Video Inspector and honest coverage report", async () => {
  const [app, html] = await Promise.all([
    readFile(new URL("../src/app.js", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8")
  ]);
  assert.match(app, /import \{ inspectVideoElement \} from "\.\/video-inspector-agent\.js"/);
  assert.match(app, /inspectVideoElement\(player, \{/);
  assert.match(app, /decodeAudioData\(mediaBytes\)/);
  assert.match(app, /audioExpected/);
  assert.match(app, /local vision-model is not connected|локальная vision-модель не подключена/i);
  assert.match(html, /id="inspectFilm"/);
  assert.match(html, /id="videoInspectorReport"/);
  assert.match(html, /id="finalFilmDownload"/);
});
