# finch-translate

Server-side translation for FinchLearn Studio (Studio #627 item 3).

The editor used to read the Google Cloud Translation API key from a
Vite build variable and call Google directly from the browser, which
delivered the provider credential to every browser user. The browser now holds no provider key: it calls
this service with the signed-in user's Supabase token, and this
service holds the key in its host environment only.

## Contract

- `GET /health` returns `{ ok, configured, service }`.
- `POST /` with header `Authorization: Bearer <user token>` and JSON
  body `{ texts: string[], from, to }` returns
  `{ translations: string[], meter }` with one translation per input,
  in order.
- Anonymous or invalid tokens get 401. Requests over the batch or
  monthly per-account character meter get 402 before any provider
  call. Failed provider calls are never charged.

## Configuration (host environment only)

- `GOOGLE_TRANSLATE_API_KEY`: the provider key. Server only, never a
  `VITE_` variable, never in the repo. Unset means the service
  reports itself unconfigured and fails closed with 503.
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`: account verification for user
  tokens (the anon key is the public client key).
- `PORT`: default 8800.
- `GOOGLE_TRANSLATE_ENDPOINT`: override for tests only.

The editor build sets `VITE_TRANSLATE_URL` to
`https://render.finchlearn.com/translate`. That variable carries an
address, not a credential.

## Deployment notes for the coordinator

- Deploy like finch-generate: copy `server.mjs`, `meter.mjs`, and
  `../jobAccess.mjs` to `/opt/finch-translate`, install
  `finch-translate.service`, and add the `nginx-translate.conf`
  location block to the render vhost.
- Acceptance follow-up from issue #627 that a build lane cannot do:
  check the provider-side restrictions on the Google key that older
  builds shipped through a Vite build variable, and rotate
  that key if it was ever in a public build. The rotated key goes
  only into this service's host environment file.
