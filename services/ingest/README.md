# finch-ingest: Studio ingest worker (issue #7)

When media is ingested (upload or recording), this service produces the
three artefacts the editor needs, from the ORIGINAL source bytes:

1. `proxy-720p.mp4` — a 720p H.264/AAC proxy (downscale only, faststart)
   for smooth editor scrubbing. Preview prefers the proxy; exports
   never use it (the contract in `packages/media/src/ingest.ts` refuses
   proxy media for export rather than falling back silently).
2. `peaks.json` — waveform peaks in the canonical `packages/media`
   shape: `{ version, buckets, bucketMs, peaks: [{ min, max }] }`,
   normalized 0..1, the same math as `computePeaks`. Shared with the
   silence (#30) and ASR (#43) consumers; no second peaks shape.
3. `thumbs-strip.jpg` — one sprite strip (frames at segment centres,
   timestamps in the manifest) for timeline and scrubber display.

## Contract

The job model, lifecycle (queued / running / done / failed with retry,
max 3 attempts), output manifest, storage keys, dedupe, and source
selection rules live in `packages/media/src/ingest.ts` and are pinned
by its tests. This service mirrors the small pure pieces (job id,
derived keys, plan, peaks math) because it is plain Node outside the
workspace; keep them in step with the package.

Jobs are scoped to the authenticated owner and verified SHA-256 of the source bytes.

- Job id: `ingest-<SHA256 of JSON array [owner, hash]>`
- Derived keys: `derived/<hash[0:2]>/<hash>/proxy-720p.mp4`,
  `derived/<hash[0:2]>/<hash>/peaks.json`,
  `derived/<hash[0:2]>/<hash>/thumbs-strip.jpg`

Re-posting a job for a hash that is queued, running, or done returns
the existing job with `deduped: true` and never re-runs FFmpeg. A
failed job under the attempt cap is requeued on re-post.

## API

Use the owner's Supabase bearer access token for all job routes.
POST /jobs takes application/octet-stream original bytes and x-job-metadata
containing encodeURIComponent(JSON.stringify(metadata)). No source URLs.
The editor must have read access to the original. Uploads use private
temporary files, so reserve disk space and limit concurrent requests at the proxy.
Metadata includes sourceR2Key (label only), contentHash and kind.
- POST returns jobId, status and deduped.
- GET /jobs/:id returns jobId, status, attempts, error and outputs.
- GET /jobs/:id/file/<artefact> returns the file
  (`proxy-720p.mp4`, `peaks.json`, or `thumbs-strip.jpg`), only when
  the job is done.
- `GET /health`

Caps: one job at a time, 10 minute job timeout, 2 GB source cap
streamed to a private file under total (15 minute) and idle
(60 second) upload deadlines, 2 active jobs or uploads per account
and 16 per process, 4 hour source duration cap, waveform peaks
aggregated incrementally from the bounded decode, finished job
files swept after 24 hours. Retained artefacts also count against
disk budgets (8 GB per account, 32 GB per process by default):
the sweep and job admission evict the oldest finished or failed
jobs first when a budget is exceeded, failed job files are removed
as soon as the attempt fails, and admission is refused with 507
when active jobs alone hold the volume over budget. FFmpeg file
outputs are capped (proxy 2 GB, thumbnail strip 64 MB) through
the ffmpeg -fs limit plus a post-run size check. Budget and cap
defaults live in services/jobAccess.mjs and can be overridden
with INGEST_RETAINED_PER_ACCOUNT_BYTES,
INGEST_RETAINED_PER_PROCESS_BYTES, INGEST_MAX_PROXY_BYTES and
INGEST_MAX_THUMBNAIL_BYTES.

## Deploy (VPS, Ubuntu 24.04, alongside finch-render)

Target location: this directory deploys to `/opt/finch-ingest` on the
InterServer VPS (the same host as finch-render, which already runs
FFmpeg there). It does not deploy from this repo's Cloudflare Pages
build and holds no database; no migration is involved.

1. Install: `ffmpeg` (already present for finch-render), Node 22 at
   /opt/node22 (already present). No npm dependencies.
2. Copy this directory to `/opt/finch-ingest`.
3. Copy services/jobAccess.mjs to /opt/jobAccess.mjs alongside the service directories.
   Set SUPABASE_URL and SUPABASE_ANON_KEY in the server environment for the
   Studio project. Configure VITE_INGEST_URL in the editor.
4. `finch-ingest.service` to `/etc/systemd/system/`, enable and start.
   The service listens on 127.0.0.1:8799 (verify the port is free on
   the box at deploy time; finch-render uses 8797).
5. TLS and reverse proxy: `nginx-ingest.conf` to
   `/etc/nginx/sites-available/ingest` and
   `certbot --nginx -d ingest.finchlearn.com`. DNS:
   `ingest.finchlearn.com` A record to the VPS, DNS-only.
6. Serve artifacts through the authenticated file route. Any future R2
   publisher must namespace derived keys by account and enforce owner access.
