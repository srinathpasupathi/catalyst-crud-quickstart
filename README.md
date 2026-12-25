# CRUD quickstart for Catalyst by Zoho

The smallest correct REST API with a database on [Catalyst by Zoho](https://catalyst.zoho.com/): one function, one table, and create, read, list, update and delete.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

Use it as the first thing you copy. It has what a small API needs and nothing else: input checks, paging, search, correct status codes, an API key and tests.

```text
curl or your server
  |  x-api-key
  v
functions/products_api     Advanced I/O function, Node.js 24
  index.js                 routes, API key, answers
  input.js                 checks everything that comes in
  store.js                 the only file that calls Catalyst
  v
Products                   a table in Data Store
```

For a coding agent, [AGENTS.md](AGENTS.md) has the current packages, the handler, the config file, and the mistakes that older Catalyst material leads to.

## Status

**Deployed and tested on 25 December 2026 in the Development environment** (India data centre, Node 24 stack). [RESULTS.md](RESULTS.md) has the commands and the answers.

- **Run live:** every route, wrong input, a missing and a wrong key, a missing product, a missing table, search with special characters, page edges and order, and 20 creates of one `sku` at the same moment.
- **Tested locally:** 14 automated tests on Node.js 24. They call the function over HTTP and use the real `@zcatalyst` packages with a small fake of the Data Store API.
- **Not tested:** the console steps for the table and its permissions (the table was made through the API), large tables, and the Production environment.

## Try the tests

You need Node.js 22 or later. No Catalyst account is needed for this part.

```bash
git clone https://github.com/srinathpasupathi/catalyst-crud-quickstart.git
cd catalyst-crud-quickstart
npm run setup
npm test
```

## Deploy it

The quickest way is to open the folder in a coding agent and paste the prompt from [PROMPT.md](PROMPT.md). To do it yourself, you need a Catalyst project and the CLI (`npm install -g zcatalyst-cli`, then `catalyst login`).

1. **Create the table.** In the console, open **CloudScale > Data Store** and create `Products` with these columns:

   | Column | Type | Mandatory | Unique |
   |---|---|---|---|
   | `sku` | Var Char, 40 | yes | **yes** |
   | `title` | Var Char, 255 | yes | no |
   | `price_cents` | BigInt | yes | no |
   | `in_stock` | Boolean | yes | no |

   Set **Is Unique** now. It [cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). Catalyst adds `ROWID` and three more columns itself.

2. **Close the table for app users.** Open its [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission of **App User**. Only the function should reach it.

3. **Set the key.** Put a long random value into `PRODUCTS_API_KEY`, for example from `openssl rand -hex 32`. Git ignores this copy.

   ```bash
   cp functions/products_api/catalyst-config.example.json functions/products_api/catalyst-config.json
   ```

4. **Install, link and deploy.** The packages are uploaded with the function, so install them first. `init` keeps the functions listed in `catalyst.json`. The deploy prints the function URL. If it stops with "socket hang up", run it again. The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

   ```bash
   npm run setup
   catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
   catalyst deploy --only functions:products_api
   ```

## The API

```bash
URL=YOUR_FUNCTION_URL    # no slash at the end
KEY=YOUR_API_KEY

curl -X POST "$URL/products" -H "x-api-key: $KEY" -H 'content-type: application/json' \
  -d '{"sku":"mug-1","title":"Blue mug","price_cents":1250,"in_stock":true}'
# {"id":"...","sku":"MUG-1","title":"Blue mug","price_cents":1250,"in_stock":true}

curl "$URL/products?q=mug&page=1&limit=20" -H "x-api-key: $KEY"
# {"products":[...],"page":1,"has_more":false}

curl "$URL/products/ID" -H "x-api-key: $KEY"
curl -X PATCH "$URL/products/ID" -H "x-api-key: $KEY" -H 'content-type: application/json' -d '{"price_cents":990}'
curl -X DELETE "$URL/products/ID" -H "x-api-key: $KEY"
```

| Field | Rule |
|---|---|
| `sku` | 1 to 40 letters, digits or hyphens. Stored in upper case, unique |
| `title` | 1 to 200 characters |
| `price_cents` | A whole number from 0 to 1,000,000,000 |
| `in_stock` | `true` or `false` |

`POST` needs all four fields. `PATCH` changes only the ones you send.

| Status | When |
|---|---|
| 200, 201, 204 | Done, created, deleted |
| 400 | Wrong input. The message names the field |
| 401 | Missing or wrong key |
| 404 | No such product or address |
| 405 | Wrong method for this address |
| 409 | Another product has this `sku` |
| 413 | The body is larger than 16 KB |
| 429 | Too many requests at once. Wait and try again. Catalyst often sends this itself, before the function runs |
| 500 | Something failed. The function log says what |

Errors from this code look like `{"error":{"code":"duplicate_sku","message":"Another product has this sku"}}`. Errors from Catalyst itself have another form, so go by the status.

## Make it yours

1. Change the fields in `FIELDS` in `input.js`.
2. Change the column names in `store.js`: `TABLE`, the `SELECT`, the `ORDER BY` and `toProduct`.
3. Change the table in the console, then `test/`.

Sort a list by a unique column. Otherwise rows with the same value can move between pages.

## Things that can catch you out

- **Old SDK versions on Node 20.** `@zcatalyst/*` 1.x needs Node.js 22 or later. On Node 20, a plain `npm install @zcatalyst/auth` quietly installs 0.0.4. Keep the versions pinned.
- **Do not call a variable `API_KEY`.** Catalyst reserves the name. A deploy with it stops with `environment_variables must not contain reserved keywords`. So this one is called `PRODUCTS_API_KEY`.
- **A missing row is not always an error.** `getRow` gives `null` and `updateRow` gives `undefined`. Only `deleteRow` fails, with the code `INVALID_ID` (measured on 25 December 2026 in the Development environment).
- **`INVALID_ID` in the log can mean that the table is missing.** A wrong table name has the same code, with the message `No such resource with the given id exists`. Compare the name in the console with `TABLE` in `store.js`.
- **`LIMIT` starts at 1.** The first page of 20 is `LIMIT 1,20` and the second `LIMIT 21,20`. Measured on the same day: `LIMIT 0,6` gives the same rows as `LIMIT 1,6`, so counting from 0 shows a row twice.
- **A query returns 300 rows at most by default.** Without a `LIMIT` the rest is missing without an error (measured on the same day). So always read in pages.
- **The wildcard in `LIKE` is [`*`, not `%`](https://docs.catalyst.zoho.com/en/cloud-scale/help/zcql/where/).** `%` finds nothing and gives no error.
- **Check the length of text yourself** before you store it, and keep the limit at or below the length of the column. The function does this in `input.js`.
- **Unique columns see `mug` and `MUG` as different, but `=` in ZCQL does not.** So the function stores every `sku` in upper case.
- **Types come back mixed.** Numbers are text, and a boolean can be `true` or `"true"`. The text `"false"` counts as true in JavaScript. `toProduct` in `store.js` handles this.
- **A `ROWID` is text.** It is too long for a JavaScript number.
- **A 409 can be about your own row.** The SDK sends a request again after a broken connection. If the first try did arrive, the second one meets it. Search for the `sku` before you tell anyone that the create failed.
- **A list can shift while you page.** If somebody adds or deletes a product between two pages, one can appear twice or be missed.
- **A deploy replaces the environment variables** with the ones in `catalyst-config.json`.

## When not to use this

- **Your users sign in.** One shared key cannot tell them apart. Use [Catalyst Authentication](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/introduction/) and `scope: 'user'` instead.
- **A web page calls the API directly.** Everybody could read the key in the browser. Keep it on a server.
- **You have a whole app in Express or Next.js.** Put it on [AppSail](https://docs.catalyst.zoho.com/en/serverless/help/appsail/introduction/).

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-express-starter](https://github.com/srinathpasupathi/catalyst-express-starter): deploy an Express app, or move your own
- [catalyst-nextjs-starter](https://github.com/srinathpasupathi/catalyst-nextjs-starter): deploy a Next.js app with a database behind it
- [catalyst-django-starter](https://github.com/srinathpasupathi/catalyst-django-starter): deploy a Django app, or move your own
- [catalyst-flask-starter](https://github.com/srinathpasupathi/catalyst-flask-starter): deploy a Flask app, or move your own

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
