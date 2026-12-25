# finch-render — Studio server renderer (issue #33)

Headless Chrome loads the Studio app's `/?render=1` page with the job's
project injected, the app's own `exportMp4Project` renders it (frames,
narration mix, burned captions), the page POSTs the MP4 back, and
FFmpeg finishes it (loudnorm to -16 LUFS when audio exists, faststart).

## API
All job routes require the owner's Supabase bearer access token except the internal callback.
- POST /jobs accepts project, width, height and captions and returns jobId.
- POST /matting/jobs accepts matte parameters and returns jobId.
- POST /jobs/:id/result requires the render page's private
  x-render-token callback grant. That credential is single-use and
  worker-only: it is issued to the headless render page, never to
  the downloading client (downloads use owner auth), it is claimed
  synchronously on first upload, revoked on acceptance, and the
  body streams to disk under a byte cap derived from the project
  length (2 MiB per second plus 16 MiB slack) with a 5 minute
  deadline. A failed transfer releases the claim for one retry.
- GET /jobs/:id returns state and metadata.
- GET /jobs/:id/file returns the finished MP4.
- `GET /health`

Egress policy (Studio #628): the render browser may only load
public destinations. A worker level policy in
`egressPolicy.mjs` runs on every request the headless browser
makes, including every redirect hop (each hop is a fresh
request and is re-validated): non http(s) schemes, credentialed
URLs, local and metadata hostnames, bare single label names,
and any destination that is, or resolves to, a private,
loopback, link local, CGNAT, multicast, reserved, or
documentation address are refused before any connection is
made, and a job that attempted one fails with that reason.
DNS is checked before the request continues and a mixed answer
(any non public address) fails closed. The only exceptions are
operator configured origins: STUDIO_URL (the Studio app the
worker was pointed at), PUBLIC_URL (its own render callback),
and any comma separated origins in
RENDER_EGRESS_TRUSTED_ORIGINS. Callers cannot add trusted
origins. Inline data and blob URLs are not network egress and
are allowed. Legitimate public media renders unchanged.

Caps: project ≤ 10 min, ≤ 1920×1080, one job at a time, result
upload capped by project length as above, downloads streamed, job
files swept after 2 hours. Deploy note (Studio #620): the render
service and the editor build carrying the render page must deploy
together; the callback contract (x-render-token header, single
upload) is unchanged for the page, but older service builds accept
repeat buffered uploads. Premium (Google) voices need a signed-in session
the render browser does not have, so jobs narrate with basic voices;
a premium-voiced project fails the job with that error, never a
silent voice swap.

## Deploy (VPS, Ubuntu 24.04)
1. Install: `ffmpeg`, Google Chrome stable .deb, Node 22 at /opt/node22.
   (Nov 19 note: the box's Ubuntu archive mirrors were unreachable;
   sources were switched to ftp.halifax.rwth-aachen.de, backup at
   /root/ubuntu.sources.bak.)
2. Copy this directory to `/opt/finch-render`, `npm install --omit=dev`.
3. Copy services/jobAccess.mjs to /opt/jobAccess.mjs alongside the service directories.
   Set SUPABASE_URL and SUPABASE_ANON_KEY in the server environment for the
   Studio project. Configure VITE_RENDER_URL in the editor.
   Render access is auto-granted at Studio tier and above: jobAccess resolves the
   caller's effective plan via the effective_plan_level() RPC (Studio #617). A
   server-managed app_metadata studio_render=true flag remains an additional
   grant path for ops and test accounts.
   Both /jobs and /matting/jobs count toward two active jobs per user and 16 per process.
4. `finch-render.service` → `/etc/systemd/system/`, enable + start.
5. TLS/reverse proxy: the VPS already runs nginx on 80/443, so use
   `nginx-render.conf` → `/etc/nginx/sites-available/render` and
   `certbot --nginx -d render.finchlearn.com`. DNS:
   `render.finchlearn.com` A → the VPS, DNS-only. The service itself
   listens on 127.0.0.1:8797 (8791 was already taken on that box).
