import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('dravex-e2e-language-initialized') !== '1') {
      localStorage.setItem('dravex-ui-language', 'en');
      sessionStorage.setItem('dravex-e2e-language-initialized', '1');
    }
  });
});

test('downloads the validated WebM file instead of only exposing a preview Blob URL', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.goto('/');
  await page.locator('#idea').fill(
    'A little fox discovers a glowing key in an old forest, follows its light to a hidden gate, opens it, and enters a peaceful garden.'
  );
  await page.locator('#make').click();
  await expect(page.locator('#status')).toContainText(/storyboard created/i);
  await expect(page.locator('#scenes button.scene')).toHaveCount(5);

  // Verify the browser download and prove the saved bytes match the validated preview Blob.
  const downloadPromise = page.waitForEvent('download', { timeout: 90_000 });
  await page.locator('#export').click();
  await expect(page.locator('#finalFilmResult')).toBeVisible({ timeout: 90_000 });

  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('dravex-cartoon-film.webm');
  expect(await download.failure()).toBeNull();

  const previewDigest = await page.locator('#finalFilmPlayer').evaluate(async video => {
    if (!video.currentSrc.startsWith('blob:')) {
      throw new Error('The validated export preview is not backed by a Blob URL.');
    }
    const response = await fetch(video.currentSrc);
    if (!response.ok) throw new Error('Could not read the validated export preview Blob.');
    const bytes = await response.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  });

  const outputPath = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(outputPath);
  const bytes = await readFile(outputPath);

  expect(bytes.length).toBeGreaterThan(0);
  expect([...bytes.subarray(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(previewDigest);

  // Re-open the bytes read back from the downloaded file, not the app's preview
  // element. This catches a download artifact that differs from the playable Blob.
  const downloadedPlayback = await page.evaluate(async byteValues => {
    const blob = new Blob([Uint8Array.from(byteValues)], { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;
    try {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Downloaded WebM metadata did not load.')), 10_000);
        video.addEventListener('loadeddata', () => { clearTimeout(timeout); resolve(); }, { once: true });
        video.addEventListener('error', () => {
          clearTimeout(timeout);
          reject(new Error(video.error?.message || 'Downloaded WebM could not be decoded.'));
        }, { once: true });
      });
      if (video.videoWidth <= 0 || video.videoHeight <= 0) {
        throw new Error('Downloaded WebM has invalid video dimensions.');
      }
      if (typeof video.requestVideoFrameCallback !== 'function') {
        throw new Error('Chromium cannot verify decoded frames from the downloaded WebM.');
      }
      await video.play();
      const firstFrameTime = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Downloaded WebM produced no decoded frame.')), 5_000);
        video.requestVideoFrameCallback((_now, metadata) => {
          clearTimeout(timeout);
          resolve(metadata.mediaTime);
        });
      });
      const laterFrameTime = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Downloaded WebM did not advance to a later decoded frame.')), 10_000);
        const nextFrame = () => video.requestVideoFrameCallback((_now, metadata) => {
          if (metadata.mediaTime >= firstFrameTime + 0.5) {
            clearTimeout(timeout);
            resolve(metadata.mediaTime);
          } else if (video.ended) {
            clearTimeout(timeout);
            reject(new Error('Downloaded WebM ended before a later frame could be decoded.'));
          } else {
            nextFrame();
          }
        });
        nextFrame();
      });
      return {
        width: video.videoWidth,
        height: video.videoHeight,
        firstFrameTime,
        laterFrameTime
      };
    } finally {
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  }, Array.from(bytes));

  expect(downloadedPlayback.width).toBeGreaterThan(0);
  expect(downloadedPlayback.height).toBeGreaterThan(0);
  expect(downloadedPlayback.laterFrameTime - downloadedPlayback.firstFrameTime).toBeGreaterThanOrEqual(0.5);
  expect(pageErrors, 'the download flow should not throw uncaught browser errors').toEqual([]);
});
