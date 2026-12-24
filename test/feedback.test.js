import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FEEDBACK } from '../src/feedback-config.js';
import { loadFeedback } from '../src/feedback-init.js';

function fakeDoc() {
  const added = [];
  return {
    added,
    body: { appendChild: (n) => added.push(n) },
    createElement: () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }),
  };
}

test('no tab while the endpoint is empty', () => {
  const doc = fakeDoc();
  assert.equal(loadFeedback({ ...FEEDBACK, endpoint: '' }, doc), null);
  assert.equal(doc.added.length, 0);
});

test('with an endpoint the script carries app, version and endpoint', () => {
  const doc = fakeDoc();
  const s = loadFeedback({ endpoint: 'https://x.workers.dev/api/feedback/abc', app: 'goldenmunch', version: '1.2.3' }, doc);
  assert.equal(doc.added.length, 1);
  assert.deepEqual(s.attrs, { 'data-app': 'goldenmunch', 'data-version': '1.2.3', 'data-endpoint': 'https://x.workers.dev/api/feedback/abc' });
});

test('config matches the project slug and package version', () => {
  assert.equal(FEEDBACK.app, 'goldenmunch');
  assert.equal(FEEDBACK.version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
});
