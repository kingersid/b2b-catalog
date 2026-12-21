import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequest } from './designs.js';

function makeBucket(objects = {}) {
  return {
    async get(key) {
      if (!Object.prototype.hasOwnProperty.call(objects, key)) return null;
      const entry = objects[key];
      return {
        body: entry.body,
        writeHttpMetadata(headers) {
          if (entry.contentType) headers.set('content-type', entry.contentType);
        },
      };
    },
  };
}

test('production never self-fetches on missing R2 image (prevents CPU limit loop)', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls++;
    return new Response('should not be called', { status: 500 });
  };

  try {
    const env = { DESIGNS_BUCKET: makeBucket({}) };
    const request = new Request('https://chandni-catalog.pages.dev/api/designs?img=designs/mid/missing.webp');
    const res = await onRequest({ request, env });
    assert.equal(res.status, 404);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('missing midUrl and webpUrl fall back to original R2 upload without 404 or fetch', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls++;
    return new Response('unexpected fetch', { status: 500 });
  };

  try {
    const env = {
      DESIGNS_BUCKET: makeBucket({
        'designs/original/abc-123.jpg': { body: 'jpg-bytes', contentType: 'image/jpeg' },
        'designs/original/only-webp.webp': { body: 'webp-bytes', contentType: 'image/webp' },
      }),
    };

    for (const key of ['designs/mid/abc-123.webp', 'designs/webp/abc-123.webp']) {
      const res = await onRequest({
        request: new Request('https://chandni-catalog.pages.dev/api/designs?img=' + encodeURIComponent(key)),
        env,
      });
      assert.equal(res.status, 200);
      assert.equal(await res.text(), 'jpg-bytes');
      assert.equal(res.headers.get('content-type'), 'image/jpeg');
      assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    }

    const webpFallback = await onRequest({
      request: new Request('https://chandni-catalog.pages.dev/api/designs?img=' + encodeURIComponent('designs/mid/only-webp.webp')),
      env,
    });
    assert.equal(webpFallback.status, 200);
    assert.equal(await webpFallback.text(), 'webp-bytes');
    assert.equal(webpFallback.headers.get('content-type'), 'image/webp');

    const origFallback = await onRequest({
      request: new Request('https://chandni-catalog.pages.dev/api/designs?img=' + encodeURIComponent('designs/original/only-webp.jpg')),
      env,
    });
    assert.equal(origFallback.status, 200);
    assert.equal(await origFallback.text(), 'webp-bytes');

    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('missing preview image falls back to original R2 upload', async () => {
  const env = { DESIGNS_BUCKET: makeBucket({
    'designs/original/preview-id.jpg': { body: 'original', contentType: 'image/jpeg' },
  }) };
  const res = await onRequest({
    request: new Request('https://chandni-catalog.pages.dev/api/designs?img=' + encodeURIComponent('designs/preview/preview-id.jpg')),
    env,
  });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'original');
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
});

test('full designs payload includes previewUrl', async () => {
  const env = {
    CATALOG_DB: { prepare(sql) { const stmt = { bind() { return stmt; }, async all() { return { results: sql.includes('d.design_id') ? [{ __total: 1, design_id: 'abc', name: 'abc.jpg', sort_order: 1 }] : [] }; } }; return stmt; } },
  };
  const response = await onRequest({ request: new Request('https://example.test/api/designs?format=full'), env });
  assert.equal(response.status, 200);
  const { designs } = await response.json();
  assert.equal(designs[0].previewUrl, 'https://example.test/api/designs?img=designs/preview/abc.jpg');
});

test('localhost proxies missing R2 images once and blocks loop header', async () => {
  const originalFetch = globalThis.fetch;
  const fetchUrls = [];
  globalThis.fetch = async (url, init) => {
    fetchUrls.push({ url, proxyHeader: init?.headers?.['x-local-proxy'] });
    return new Response('remote-bytes', { status: 200, headers: { 'content-type': 'image/jpeg' } });
  };

  try {
    const env = { DESIGNS_BUCKET: makeBucket({}) };
    const localReq = new Request('http://localhost:8788/api/designs?img=designs/original/abc.jpg');
    const res = await onRequest({ request: localReq, env });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'remote-bytes');
    assert.equal(fetchUrls.length, 1);
    assert.equal(fetchUrls[0].proxyHeader, '1');

    const loopedReq = new Request('http://localhost:8788/api/designs?img=designs/original/abc.jpg', {
      headers: { 'x-local-proxy': '1' },
    });
    const loopedRes = await onRequest({ request: loopedReq, env });
    assert.equal(loopedRes.status, 404);
    assert.equal(fetchUrls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects invalid or traversal image keys', async () => {
  const env = { DESIGNS_BUCKET: makeBucket({}) };
  for (const badKey of ['etc/passwd', 'designs/../secret.jpg']) {
    const res = await onRequest({
      request: new Request('https://chandni-catalog.pages.dev/api/designs?img=' + encodeURIComponent(badKey)),
      env,
    });
    assert.equal(res.status, 400);
  }
});

test('isolates Gota Pati designs into gotapati=1 sub-catalog and excludes from default/upcoming', async () => {
  const queries = [];
  const env = {
    CATALOG_DB: {
      prepare(sql) {
        queries.push(sql);
        const stmt = {
          bind() { return stmt; },
          async all() {
            return { results: [] };
          },
        };
        return stmt;
      },
    },
  };

  await onRequest({ request: new Request('https://chandni-catalog.pages.dev/api/designs?format=pages'), env });
  assert.match(queries[0], /COALESCE\(d\.is_upcoming, 0\) = 0/);
  assert.match(queries[0], /COALESCE\(d\.is_gotapati, 0\) = 0/);

  await onRequest({ request: new Request('https://chandni-catalog.pages.dev/api/designs?format=pages&gotapati=1'), env });
  assert.match(queries[1], /COALESCE\(d\.is_gotapati, 0\) = 1/);

  await onRequest({ request: new Request('https://chandni-catalog.pages.dev/api/designs?format=pages&upcoming=1'), env });
  assert.match(queries[2], /COALESCE\(d\.is_upcoming, 0\) = 1/);
  assert.match(queries[2], /COALESCE\(d\.is_gotapati, 0\) = 0/);
});

test('chunks price lookup queries to stay within D1 SQL variable limit', async () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({
    __total: 40,
    design_id: `DESIGN-${i}`,
    name: `Photo_${i}.JPG`,
    sort_order: 40 - i,
  }));
  const prices = {
    'DESIGN-0': 100,
    'photo_39': 250,
  };
  const priceBatchSizes = [];
  const env = {
    CATALOG_DB: {
      prepare(sql) {
        let bound = [];
        const stmt = {
          bind(...args) { bound = args; return stmt; },
          async all() {
            if (sql.includes('FROM prices WHERE item_id IN')) {
              priceBatchSizes.push(bound.length);
              assert.ok(bound.length <= 100, `Expected <= 100 SQL vars, got ${bound.length}`);
              return {
                results: bound
                  .filter((k) => Object.prototype.hasOwnProperty.call(prices, k))
                  .map((k) => ({ item_id: k, price: prices[k] })),
              };
            }
            return { results: rows };
          },
        };
        return stmt;
      },
    },
  };

  const res = await onRequest({
    request: new Request('https://chandni-catalog.pages.dev/api/designs?format=pages&limit=100&page=1'),
    env,
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.designs.length, 40);
  assert.equal(data.designs[0].rate, 100);
  assert.equal(data.designs[39].rate, 250);
  assert.ok(priceBatchSizes.length >= 2, 'Expected multiple price lookup batches');
});
