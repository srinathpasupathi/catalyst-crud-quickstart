'use strict';
// The only file that talks to Catalyst.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');
const { ApiError, noSuchProduct } = require('./input');

const TABLE = 'Products';

// Call this in every request: the SDK reads headers that Catalyst adds to the request.
async function openStore(req) {
  // Admin scope, because callers use our API key and have no Catalyst sign-in.
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);
  const table = datastore.table(TABLE);

  return {
    async list({ page, limit, q }) {
      // ZCQL has no bound parameters. The wildcard is *, not %.
      const where = q ? ` WHERE title LIKE ${quote(`*${q}*`)}` : '';
      const first = (page - 1) * limit + 1; // LIMIT first,count: the first row is number 1.
      const rows = await datastore.executeZCQLQuery(
        // One row more than asked for tells whether there is a next page. A query returns 300 rows at most.
        `SELECT ROWID, sku, title, price_cents, in_stock FROM ${TABLE}${where} ORDER BY sku ASC LIMIT ${first},${limit + 1}`,
      );
      // Each row is wrapped in the table name.
      const products = rows.map((row) => toProduct(row[TABLE]));
      return { products: products.slice(0, limit), page, has_more: products.length > limit };
    },
    create: async (product) => toProduct(await table.insertRow(product).catch(duplicateSku)),
    // For a ROWID that does not exist, getRow gives null and updateRow gives undefined. Neither one fails.
    get: async (id) => found(await table.getRow(id)),
    update: async (id, changes) => found(await table.updateRow({ ROWID: id, ...changes }).catch(duplicateSku)),
    async remove(id) {
      // deleteRow fails with INVALID_ID, for a missing row and also for a missing table.
      // Reading first tells them apart: a missing table makes getRow fail, and that stays a 500.
      await this.get(id);
      await table.deleteRow(id).catch((err) => { throw err?.code === 'INVALID_ID' ? noSuchProduct() : err; });
    },
  };
}

const quote = (text) => `'${text.replaceAll("'", "''")}'`;

// Numbers come back as text. Booleans come back as true or as "true".
const toProduct = (row) => ({
  id: row.ROWID,
  sku: row.sku,
  title: row.title,
  price_cents: Number(row.price_cents),
  in_stock: row.in_stock === true || row.in_stock === 'true',
});

function found(row) {
  if (!row) throw noSuchProduct();
  return toProduct(row);
}

// The unique column decides, also between two requests that arrive together. Do not check first with a SELECT.
function duplicateSku(err) {
  throw err?.code === 'DUPLICATE_VALUE' ? new ApiError(409, 'duplicate_sku', 'Another product has this sku') : err;
}

module.exports = { openStore };
