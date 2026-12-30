import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneSite } from '../tools/phone-site.js';

test('every page of the app on a phone knows that it is in the app', async () => {
  for (const app of ['android', 'ios']) {
    const { index, files } = await phoneSite({ host: 'play.example.org', app });
    for (const page of [index.pages.play, index.pages.live]) {
      const { file, headers } = index.files[page];
      assert.match(files.get(file).toString(), new RegExp(`<html lang="en" data-app="${app}"`), page);
      assert.match(headers['content-security-policy'], /connect-src 'self' wss:\/\/play\.example\.org ws:\/\/play\.example\.org;/);
    }
  }
});
