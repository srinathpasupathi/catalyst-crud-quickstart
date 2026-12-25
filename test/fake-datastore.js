'use strict';
// A small in-memory stand-in for the Data Store REST API, so the tests run the real
// @zcatalyst packages. It copies the behaviour that store.js relies on. It is not proof
// of how the real service behaves.
const http = require('node:http');

const LENGTHS = { sku: 40, title: 255 };
const fail = (status, code) => Object.assign(new Error(code), { status, code });

async function startFake() {
  const fake = { rows: [], queries: [], refuse: null, noTable: false };
  let nextId = 9007199254740993n; // Longer than a JavaScript number can hold exactly.

  function store(target, values) {
    for (const [column, value] of Object.entries(values)) {
      if (!['sku', 'title', 'price_cents', 'in_stock'].includes(column)) throw fail(400, 'INVALID_INPUT');
      // Unique columns see "mug" and "MUG" as different values.
      if (column === 'sku' && fake.rows.some((r) => r !== target && r.sku === value)) throw fail(409, 'DUPLICATE_VALUE');
    }
    // Numbers and booleans become text. Longer text does not fit, so the app must check the length.
    for (const [column, value] of Object.entries(values)) target[column] = String(value).slice(0, LENGTHS[column]);
    return target;
  }

  function query(zcql) {
    fake.queries.push(zcql);
    const [, columns, like, start, count] =
      /^SELECT (.+?) FROM Products(?: WHERE title LIKE '((?:[^']|'')*)')? ORDER BY sku ASC LIMIT (\d+),(\d+)$/.exec(zcql) || [];
    if (!columns || Number(count) > 300) throw fail(400, 'ZCQL_ERROR');
    // * matches any text and ? one character. % is an ordinary character. Case is ignored.
    const pattern = like === undefined ? /^/ : new RegExp(`^${like.replaceAll("''", "'")
      .replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, 'iu');
    const skip = Math.max(Number(start) - 1, 0); // 0 and 1 both mean the first row.
    return fake.rows.filter((r) => pattern.test(r.title))
      .sort((a, b) => (a.sku < b.sku ? -1 : 1))
      .slice(skip, skip + Number(count))
      .map((r) => ({ Products: { ...Object.fromEntries(columns.split(', ').map((c) => [c, r[c]])), in_stock: r.in_stock === 'true' } }));
  }

  function rows(method, id, body) {
    const find = (rowId) => {
      if (typeof rowId !== 'string') throw fail(400, 'INVALID_INPUT'); // A number would have lost digits.
      if (BigInt(rowId) > 9223372036854775807n) throw fail(400, 'INVALID_INPUT');
      return fake.rows.find((r) => r.ROWID === rowId);
    };
    if (method === 'POST') {
      return body.map((values) => {
        const row = store({}, values);
        row.ROWID = String(nextId++);
        fake.rows.push(row);
        return { ...row };
      });
    }
    // Missing rows, as measured on the live service: PATCH leaves them out, GET gives null, only DELETE fails.
    if (method === 'PATCH') {
      return body.flatMap(({ ROWID, ...values }) => {
        const row = find(ROWID);
        return row ? { ...store(row, values), in_stock: row.in_stock === 'true' } : [];
      });
    }
    const row = find(id);
    if (method === 'GET') return row ? { ...row, in_stock: row.in_stock === 'true' } : null;
    if (method === 'DELETE') {
      if (!row) throw fail(404, 'INVALID_ID');
      return void fake.rows.splice(fake.rows.indexOf(row), 1);
    }
    throw fail(400, 'BAD_REQUEST');
  }

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
    const path = new URL(req.url, 'http://local').pathname.replace(/^\/baas\/v1\/project\/\w+/, '');
    let status = 200;
    let data;
    try {
      if (req.headers.authorization !== 'Zoho-oauthtoken admin') throw fail(401, 'NO_ACCESS');
      if (fake.refuse) throw fake.refuse;
      const [, id] = /^\/table\/Products\/row(?:\/(\d+))?$/.exec(path) || [null];
      // A missing table has the same code as a missing row, except in a query.
      if (fake.noTable) throw path === '/query' ? fail(400, 'ZCQL QUERY ERROR') : fail(404, 'INVALID_ID');
      if (path === '/query') data = query(body.query);
      else if (path.startsWith('/table/Products/row')) data = rows(req.method, id, body);
      else throw fail(400, 'BAD_REQUEST');
    } catch (err) {
      if (!err.status) throw err;
      status = err.status;
      data = { error_code: err.code, message: err.message };
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: status === 200 ? 'success' : 'failure', data }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.X_ZOHO_CATALYST_CONSOLE_URL = `http://127.0.0.1:${server.address().port}`;
  fake.stop = () => { server.closeAllConnections(); server.close(); };
  return fake;
}

// What Catalyst adds to a request before the function sees it. The caller is not signed in.
const catalystHeaders = {
  'x-zc-projectid': '1',
  'x-zc-project-key': '1',
  'x-zc-environment': 'Development',
  'x-zc-project-domain': 'example.test',
  'x-zc-admin-cred-type': 'token',
  'x-zc-admin-cred-token': 'admin',
};

module.exports = { startFake, catalystHeaders };
