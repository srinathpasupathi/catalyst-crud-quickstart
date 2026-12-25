# Test results

What happened when this version ran on a live Catalyst project. The data was made up.

## Setup

| | |
|---|---|
| Date | 25 December 2026 |
| Environment | Development, India data centre |
| Function | Advanced I/O, `node24` stack |
| CLI | `zcatalyst-cli` 1.27.2 |
| Packages | `@zcatalyst/auth` 1.0.1, `@zcatalyst/datastore` 1.0.0 |

Other tests used the same project at the same time, so the number of 429 answers below says little about your own project. The project already had a `Products` table, so the live copy used another table name. The table was made through the Catalyst API with the columns from the README, not by hand in the console.

## Local tests

```bash
npm run setup
npm test
```

14 passed, 0 failed, on Node.js 24. Six rules were broken on purpose, one at a time (key check, quote escaping, first row of a page, upper case, missing row, read before delete). At least one test failed each time.

## Deploy

```bash
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy --only functions:products_api --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
```

`init` kept the function in `catalyst.json`. The deploy printed the function URL.

## Every route

The curl commands from the README, and the same routes again with wrong input:

| Request | Answer |
|---|---|
| Create `mug-1` | 201, stored as `MUG-1` |
| Create `MUG-1` again | 409 `duplicate_sku` |
| Change the `sku` to one that another product has | 409 |
| Read, change the price, set `in_stock` to `false` | 200 with the new values and real types |
| Delete | 204 without a body |
| Read, change or delete it again | 404 |
| An ID that never existed, or is above the 64-bit limit | 404 |
| No key, wrong key | 401 |
| Broken JSON, empty body, price as text, title of 201 characters | 400 |
| Body of 20 KB | 413 |
| `PUT /products` | 405, `Allow: GET, POST` |
| `PUT /products/ID` | 405, `Allow: GET, PATCH, DELETE` |

`PATCH`, `DELETE`, the empty 204 and the `Allow` header passed through Catalyst unchanged. `HEAD` got a 405 and `OPTIONS` a 400 from Catalyst itself.

## What Data Store answers when something is missing

Called directly through the SDK:

| Call | Missing row | Missing table |
|---|---|---|
| `getRow` | `null` | `INVALID_ID`, 404 |
| `updateRow` | `undefined` | `INVALID_ID`, 404 |
| `deleteRow` | `INVALID_ID`, 404, `No such row with the given id exists` | `INVALID_ID`, 404 |
| `insertRow` | | `INVALID_ID`, 404 |
| `executeZCQLQuery` | `[]` | `ZCQL QUERY ERROR`, 400 |

For a missing table, the message of the row calls is `No such resource with the given id exists`. With a wrong table name on purpose, all five routes answered 500, and the log line had that code and message.

## The same sku at the same moment

20 creates sent together, six rounds, in two versions of the code:

| Round | 201 | 409 | 429 from Catalyst | Rows in the table |
|---|---|---|---|---|
| 1 | 1 | 16 | 3 | 1 |
| 2 | 1 | 15 | 4 | 1 |
| 3 | 1 | 16 | 3 | 1 |
| 4 | 1 | 8 | 11 | 1 |
| 5 | 1 | 10 | 9 | 1 |
| 6 | 1 | 10 | 9 | 1 |

A 429 never reached the function. So 20 inserts were also started together inside one function, four rounds: one stored and 19 `DUPLICATE_VALUE` each time.

Data Store can also refuse a call inside the function: 8 of 120 overlapping queries got `TOO_MANY_REQUESTS`. The API turns that into its own 429. That part was tested locally only.

Three deletes of one product at the same moment gave only 204 and 404, and sometimes more than one 204.

## Pages and order

23 products, read with a limit of 1, 5, 22, 23, 24 and 100: every product once, and no empty last page. The order of `sku` was `-X 0 10 9 A A--1 A-1 A-10 A-2 A1 AA AB B`. It is the order of text, so `10` comes before `9`. A page after the end is an empty list.

## Search

| Search | Found |
|---|---|
| `o'brien`, `O'BRIEN` | O'Brien mug |
| `cafe`, `CAFÉ`, `creme` | Café crème |
| `&`, `salt & p` | Salt & pepper |
| `+`, `c++` | C++ book |
| `/`, `1/2` | Half 1/2 inch |
| `' OR '' LIKE '` | nothing |
| `*`, `?`, `%`, `\`, `_` | 400, because these are not allowed in a search |

Titles that contain `*`, `?`, `%` or `\` can be stored. A title of 200 Chinese characters and one of 100 emoji came back whole.

## Found and fixed

- **The key had a reserved name.** It was called `API_KEY`, and a deploy stopped with `environment_variables must not contain reserved keywords`. Now it is `PRODUCTS_API_KEY`.
- **A missing product was a 500** for `GET` and `PATCH`, because the code waited for an error that never comes.
- **A missing table looked like a missing product** for all routes with an ID. Now it is a 500 with a line in the log.
- **An ID above the 64-bit limit was a 500.** Now it is a 404.
- **A refused Data Store call was a 500.** Now it is a 429.

## Not tested

The console steps for the table and its permissions, large tables, a broken connection between the function and Data Store, and the Production environment.
