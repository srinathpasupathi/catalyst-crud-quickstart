'use strict';
// Routes. A Catalyst Advanced I/O function is a plain Node.js request handler.
const { createHash, timingSafeEqual } = require('node:crypto');
const { ApiError, readId, readPage, readProduct } = require('./input');
const { openStore } = require('./store');

const MAX_BODY_BYTES = 16 * 1024;

module.exports = async (req, res) => {
  try {
    checkKey(req);
    const url = new URL(`http://local${req.url}`);
    const [collection, id, ...rest] = url.pathname.split('/').filter(Boolean);
    if (collection !== 'products' || rest.length) throw new ApiError(404, 'no_route', 'Use /products or /products/ID');

    // Check the input first. Only a good request opens the store.
    const route = `${req.method} ${id === undefined ? 'list' : 'item'}`;
    if (route === 'GET list') {
      const page = readPage(url.searchParams);
      return send(res, 200, await (await openStore(req)).list(page));
    }
    if (route === 'POST list') {
      const product = readProduct(await readJson(req));
      return send(res, 201, await (await openStore(req)).create(product));
    }
    if (route === 'GET item') {
      const rowId = readId(id);
      return send(res, 200, await (await openStore(req)).get(rowId));
    }
    if (route === 'PATCH item') {
      const rowId = readId(id);
      const changes = readProduct(await readJson(req), { partial: true });
      return send(res, 200, await (await openStore(req)).update(rowId, changes));
    }
    if (route === 'DELETE item') {
      const rowId = readId(id);
      await (await openStore(req)).remove(rowId);
      return send(res, 204);
    }
    res.setHeader('Allow', id === undefined ? 'GET, POST' : 'GET, PATCH, DELETE');
    throw new ApiError(405, 'method_not_allowed', `${req.method} is not possible here`);
  } catch (err) {
    if (err instanceof ApiError) return send(res, err.status, { error: { code: err.code, message: err.message } });
    // Data Store can refuse a call when too many run at once. The caller can try again.
    if (err?.statusCode === 429) return send(res, 429, { error: { code: 'busy', message: 'Too many requests. Try again shortly' } });
    // SDK errors are often plain objects. Log chosen fields only, never the whole error.
    console.error('products_api failed', { status: err?.statusCode, code: err?.code, message: err?.message });
    return send(res, 500, { error: { code: 'internal', message: 'Something went wrong' } });
  }
};

function checkKey(req) {
  const digest = (value) => createHash('sha256').update(String(value)).digest();
  const expected = process.env.PRODUCTS_API_KEY;
  // Without a real key the API stays closed. (The plain name API_KEY is reserved in Catalyst.)
  if (!expected || expected.length < 32) throw new Error('Set PRODUCTS_API_KEY to at least 32 characters');
  if (!timingSafeEqual(digest(req.headers['x-api-key']), digest(expected))) {
    throw new ApiError(401, 'unauthorized', 'Send a valid x-api-key header');
  }
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new ApiError(413, 'too_large', 'The body can have 16 KB at most');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'bad_json', 'The body is not valid JSON');
  }
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}
