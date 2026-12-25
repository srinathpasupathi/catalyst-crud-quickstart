'use strict';
// Calls the function over HTTP, with the real Catalyst SDK and a fake Data Store.
const { after, before, beforeEach, mock, test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const http = require('node:http');
const { catalystHeaders, startFake } = require('./fake-datastore');

const KEY = 'test-key-0123456789-0123456789-01';
const MUG = { sku: 'mug-1', title: "O'Brien mug", price_cents: 1250, in_stock: false };
let fake;
let server;
let logged;

before(async () => {
  fake = await startFake(); // First, because the SDK reads the address when it loads.
  const handler = require('../functions/products_api');
  server = http.createServer((req, res) => handler(Object.assign(req, { headers: { ...req.headers, ...catalystHeaders } }), res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});
after(() => { fake.stop(); server.closeAllConnections(); server.close(); });
beforeEach(() => {
  process.env.PRODUCTS_API_KEY = KEY;
  Object.assign(fake, { rows: [], queries: [], refuse: null, noTable: false });
  mock.restoreAll();
  logged = mock.method(console, 'error', () => {}).mock;
});

async function call(method, path, body, headers = { 'x-api-key': KEY }) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, headers, body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text && JSON.parse(text), allow: res.headers.get('allow') };
}
const add = async (changes) => (await call('POST', '/products', { ...MUG, ...changes })).body;

test('creates, reads, updates and deletes a product', async () => {
  const created = await call('POST', '/products', MUG);
  assert.equal(created.status, 201);
  const { id, ...product } = created.body;
  // Real types, although Data Store answers with text. "false" would be true in JavaScript.
  assert.deepEqual(product, { sku: 'MUG-1', title: "O'Brien mug", price_cents: 1250, in_stock: false });
  assert.equal(id, fake.rows[0].ROWID);

  assert.deepEqual((await call('GET', `/products/${id}`)).body, created.body);
  const updated = await call('PATCH', `/products/${id}`, { price_cents: 0, in_stock: true });
  assert.deepEqual(updated, { status: 200, allow: null, body: { ...created.body, price_cents: 0, in_stock: true } });
  assert.deepEqual(await call('DELETE', `/products/${id}`), { status: 204, allow: null, body: '' });
  assert.equal(fake.rows.length, 0);
});

test('a missing product is a 404 for every method', async () => {
  for (const id of ['123', 'abc', "1'", '9999999999999999999', '12345678901234567890']) {
    const path = `/products/${encodeURIComponent(id)}`;
    assert.equal((await call('GET', path)).status, 404, id);
    assert.equal((await call('PATCH', path, { price_cents: 1 })).status, 404, id);
    assert.equal((await call('DELETE', path)).status, 404, id);
  }
});

test('a missing table is a 500 with a line in the log, not a missing product', async () => {
  fake.noTable = true;
  const answers = [await call('GET', '/products'), await call('POST', '/products', MUG), await call('GET', '/products/1'),
    await call('PATCH', '/products/1', { price_cents: 1 }), await call('DELETE', '/products/1')];
  assert.deepEqual(answers.map((a) => a.status), [500, 500, 500, 500, 500]);
  assert.equal(logged.callCount(), 5);
});

test('two deletes at the same moment: nobody gets a 500', async () => {
  const { id } = await add();
  const statuses = (await Promise.all([call('DELETE', `/products/${id}`), call('DELETE', `/products/${id}`)])).map((a) => a.status);
  assert.ok(statuses.includes(204) && statuses.every((s) => s === 204 || s === 404), statuses.join());
});

test('the same sku is a 409, in any case and also when requests arrive together', async () => {
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => call('POST', '/products', { ...MUG, sku: i % 2 ? 'mug' : 'MUG' })));
  assert.deepEqual(answers.map((a) => a.status).sort(), [201, ...Array(19).fill(409)]);
  const other = await add({ sku: 'cup' });
  assert.equal((await call('PATCH', `/products/${other.id}`, { sku: 'Mug' })).status, 409);
});

test('paging shows every row once', async () => {
  for (let i = 0; i < 7; i++) await add({ sku: `P${i}` });
  const seen = [];
  let page = 1;
  let more = true;
  while (more) {
    const { body } = await call('GET', `/products?limit=3&page=${page}`);
    assert.equal(body.page, page++);
    seen.push(...body.products.map((p) => p.sku));
    more = body.has_more;
  }
  assert.deepEqual(seen, ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6']);
  assert.equal(page, 4);
  // A full last page has no next page.
  assert.equal((await call('GET', '/products?limit=7')).body.has_more, false);
  assert.deepEqual((await call('GET', '/products?page=9')).body, { products: [], page: 9, has_more: false });
});

test('a list has the same types as a single product', async () => {
  const products = [await add({ sku: 'a', in_stock: true }), await add({ sku: 'b', in_stock: false })];
  assert.deepEqual((await call('GET', '/products')).body.products, products);
});

test('every Catalyst service class gets the app', () => {
  const source = readFileSync(require.resolve('../functions/products_api/store'), 'utf8');
  assert.deepEqual(source.match(/new \w+\(.*?\)/g).filter((text) => !text.startsWith('new ApiError')), ['new Datastore(app)']);
});

test('search finds part of a title and keeps the text inside the quotes', async () => {
  await add();
  await add({ sku: 'cup', title: 'Blue cup' });
  const search = async (q) => call('GET', `/products?q=${encodeURIComponent(q)}`);
  assert.deepEqual((await search('BLUE')).body.products.map((p) => p.sku), ['CUP']);
  assert.deepEqual((await search("o'brien")).body.products.map((p) => p.sku), ['MUG-1']);
  assert.deepEqual((await search("x' OR ROWID > 0 OR title LIKE '")).status, 400);
  assert.deepEqual((await search("' OR '' LIKE '")).body.products, []);
  for (const q of ['*', '?', '%', '\\', 'a"b', 'a;b', 'a\nb', 'x'.repeat(51)]) assert.equal((await search(q)).status, 400, q);
});

test('wrong input is a 400 and never reaches Data Store', async () => {
  const wrong = [
    { ...MUG, sku: undefined }, { ...MUG, sku: '' }, { ...MUG, sku: 'a b' }, { ...MUG, sku: 'x'.repeat(41) }, { ...MUG, sku: 5 },
    { ...MUG, title: ' ' }, { ...MUG, title: 'x'.repeat(201) }, { ...MUG, title: null },
    { ...MUG, price_cents: '1250' }, { ...MUG, price_cents: 12.5 }, { ...MUG, price_cents: -1 },
    { ...MUG, in_stock: 'false' }, { ...MUG, ROWID: '1' }, { ...MUG, constructor: 1 },
    {}, [], null, 'not json', '"text"',
  ];
  for (const body of wrong) assert.equal((await call('POST', '/products', body)).status, 400, JSON.stringify(body));
  for (const body of [{}, { title: '' }, { ROWID: '2' }]) assert.equal((await call('PATCH', '/products/1', body)).status, 400);
  for (const query of ['page=0', 'page=-1', 'page=1.5', 'page=x', 'page=10001', 'limit=0', 'limit=101', 'limit=']) {
    assert.equal((await call('GET', `/products?${query}`)).status, 400, query);
  }
  assert.equal((await call('POST', '/products', { ...MUG, title: 'x'.repeat(20000) })).status, 413);
  assert.deepEqual([fake.rows, fake.queries], [[], []]);
});

test('without the right key nothing works', async () => {
  for (const headers of [{}, { 'x-api-key': 'wrong' }, { 'x-api-key': `${KEY}x` }]) {
    assert.equal((await call('GET', '/products', undefined, headers)).status, 401);
    assert.equal((await call('POST', '/products', MUG, headers)).status, 401);
  }
  // A forgotten or short key closes the API. It never opens it.
  for (const key of [undefined, 'replace-me']) {
    if (key) process.env.PRODUCTS_API_KEY = key; else delete process.env.PRODUCTS_API_KEY;
    assert.equal((await call('GET', '/products', undefined, { 'x-api-key': String(key) })).status, 500);
  }
  assert.deepEqual([fake.rows, fake.queries], [[], []]);
});

test('unknown addresses and methods', async () => {
  assert.equal((await call('GET', '/')).status, 404);
  assert.equal((await call('GET', '/products/1/2')).status, 404);
  assert.deepEqual([(await call('PUT', '/products')).status, (await call('PUT', '/products')).allow], [405, 'GET, POST']);
  assert.deepEqual([(await call('POST', '/products/1', MUG)).status, (await call('PUT', '/products/1')).allow], [405, 'GET, PATCH, DELETE']);
});

test('too many Data Store calls at once is a 429, so the caller knows to try again', async () => {
  fake.refuse = Object.assign(new Error('Concurrency limit reached'), { status: 429, code: 'TOO_MANY_REQUESTS' });
  for (const [method, path, body] of [['GET', '/products'], ['POST', '/products', MUG], ['DELETE', '/products/1']]) {
    const answer = await call(method, path, body);
    assert.deepEqual([answer.status, answer.body.error.code], [429, 'busy']);
  }
});

test('a failure in Data Store is a 500 without details, and the log has chosen fields only', async () => {
  fake.refuse = Object.assign(new Error('internal detail'), { status: 500, code: 'INTERNAL_SERVER_ERROR' });
  const answer = await call('GET', '/products');
  assert.deepEqual(answer.body, { error: { code: 'internal', message: 'Something went wrong' } });
  assert.equal(answer.status, 500);
  assert.deepEqual(logged.calls[0].arguments[1], { status: 500, code: 'INTERNAL_SERVER_ERROR', message: 'internal detail' });
});
