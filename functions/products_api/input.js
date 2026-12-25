'use strict';
// Checks everything that comes from outside. Knows nothing about Catalyst.

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const bad = (message) => new ApiError(400, 'invalid_input', message);
const noSuchProduct = () => new ApiError(404, 'not_found', 'No such product');

// Each function returns the clean value, or undefined if the value is wrong.
const FIELDS = {
  // One case only: a unique column treats "mug" and "MUG" as different values.
  sku: {
    rule: '1 to 40 letters, digits or hyphens',
    clean: (v) => (typeof v === 'string' && /^[a-z0-9-]{1,40}$/i.test(v) ? v.toUpperCase() : undefined),
  },
  // Check the length here, below the 255 of the column. Do not leave it to the database.
  title: {
    rule: 'text with 1 to 200 characters',
    clean: (v) => (typeof v === 'string' && v.trim() && v.trim().length <= 200 ? v.trim() : undefined),
  },
  price_cents: {
    rule: 'a whole number from 0 to 1000000000',
    clean: (v) => (Number.isInteger(v) && v >= 0 && v <= 1_000_000_000 ? v : undefined),
  },
  in_stock: {
    rule: 'true or false',
    clean: (v) => (typeof v === 'boolean' ? v : undefined),
  },
};

// POST needs every field. PATCH (partial) needs at least one.
function readProduct(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Send a JSON object');
  const names = Object.keys(body);
  const unknown = names.find((name) => !Object.hasOwn(FIELDS, name));
  if (unknown !== undefined) throw bad(`Unknown field. Use ${Object.keys(FIELDS).join(', ')}`);
  if (!names.length) throw bad('Send at least one field');

  const product = {};
  for (const [name, { rule, clean }] of Object.entries(FIELDS)) {
    if (partial && !names.includes(name)) continue;
    product[name] = clean(body[name]);
    if (product[name] === undefined) throw bad(`${name} must be ${rule}`);
  }
  return product;
}

// A ROWID is too long for a JavaScript number, so it stays text. Data Store refuses one above the 64-bit limit.
function readId(id) {
  if (!/^\d{1,19}$/.test(id) || BigInt(id) > 9223372036854775807n) throw noSuchProduct();
  return id;
}

function readPage(params) {
  const number = (name, fallback, max) => {
    const value = params.get(name) ?? String(fallback);
    if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > max) throw bad(`${name} must be a number from 1 to ${max}`);
    return Number(value);
  };
  const q = params.get('q')?.trim() || '';
  // This text goes into a query. The wildcards * and ? and the backslash are not on the list.
  if (!/^[\p{L}\p{M}\p{N} '&.,+/-]{0,50}$/u.test(q)) throw bad("q may have 50 characters: letters, digits, spaces and ' & . , + / -");
  return { page: number('page', 1, 10000), limit: number('limit', 20, 100), q };
}

module.exports = { ApiError, noSuchProduct, readId, readPage, readProduct };
