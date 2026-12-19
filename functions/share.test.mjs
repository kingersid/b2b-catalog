import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequest } from './share.js';

test('share page advertises the preview variant and generated dimensions', async () => {
  const env = {
    CATALOG_DB: { prepare() { const stmt = { bind() { return stmt; }, async all() { return { results: [{ design_id: '920b0d39-e7c6-4c5d-9707-cd68d0410a46', name: 'PS-01', sort_order: 1, rn: 1, total: 1 }] }; } }; return stmt; } },
    DESIGNS_BUCKET: { async head() { return { customMetadata: { width: '600', height: '618' } }; }, async get() { throw new Error('head() metadata should avoid downloading the preview'); } },
  };
  const response = await onRequest({ request: new Request('https://chandni-catalog.pages.dev/share?id=920b0d39-e7c6-4c5d-9707-cd68d0410a46'), env });
  const html = await response.text();
  assert.match(html, /property="og:image" content="https:\/\/chandni-catalog\.pages\.dev\/api\/designs\?img=designs%2Fpreview%2F920b0d39-e7c6-4c5d-9707-cd68d0410a46\.jpg"/);
  assert.match(html, /property="og:image:width" content="600"/);
  assert.match(html, /property="og:image:height" content="618"/);
  assert.match(html, /name="twitter:image" content="https:\/\/chandni-catalog\.pages\.dev\/api\/designs\?img=designs%2Fpreview%2F920b0d39-e7c6-4c5d-9707-cd68d0410a46\.jpg"/);
});

function jpeg(width, height) {
  const bytes = new Uint8Array(2 + 2 + 2 + 2 + 5 + 2);
  bytes.set([0xff,0xd8,0xff,0xc0,0,7,8,(height >> 8)&255,height&255,(width >> 8)&255,width&255,0xff,0xd9]);
  return bytes.buffer;
}
