# finch-asr — Studio speech recognition service (issue #43)

Automatic speech recognition with word level timestamps for voice
clips and speech footage at ingest. The browser never runs ASR: the
editor and the media ingest worker queue jobs here, this service
extracts audio with FFmpeg and calls the recognition engine, and the
finished ClipTranscript is stored back on the clip under
`extensions["x-finch-studio"].transcript` (the contract lives in
`packages/media/src/transcript.ts`).

## Target location

The InterServer VPS, alongside finch-render: `/opt/finch-asr`,
public name `asr.finchlearn.com`, service port 8799 on localhost
behind nginx. This lane built the service in-tree only; deploying it
is ship point work (see the lane MANIFEST).

## API

Use the owner's Supabase bearer access token for all job routes.
POST /jobs takes application/octet-stream original bytes and x-job-metadata
containing encodeURIComponent(JSON.stringify(metadata)). No source URLs.
The editor must have read access to the original. Uploads use private
temporary files, so reserve disk space and limit concurrent requests at the proxy.
Metadata includes clipId, contentHash and optional language. In-flight reuse
also requires matching account, language and server-computed byte digest.
POST returns jobId. GET /jobs/:id returns state, error and transcript.
GET /health is public.

## Engine

Current binding (Studio #617, reworked 2026-12-25): Google's
dedicated transcription model `gemini-transcribe-1` on the Gemini
interactions API. The service sends the extracted 16 kHz mono WAV to
`POST /v1beta/interactions` (inline audio up to 15 MB, larger clips
via the Gemini Files API) with a verbatim transcription config at
word timestamp granularity. The model returns force-aligned
`word_info` annotations: a real start/end offset per word and the
detected BCP-47 language; it reports no confidence scores. Word ends
are clamped against the next word's start (an end can stretch across
a following pause), and caption segments are synthesized from the
words by sentence punctuation and pauses, mapped onto the same
ClipTranscript contract the Whisper binding produced. The engine
family lives behind the one `transcribeWithGemini` function, so a
future engine swap keeps the same job API.

## Deploy (VPS, Ubuntu 24.04)

1. Install: `ffmpeg`, Node 22 at /opt/node22 (already present for finch-render).
2. Copy this directory to `/opt/finch-asr`. No `npm install` needed; there are no dependencies.
3. `/opt/finch-asr/asr.env` (600 perms) with the secret NAMES below set to real values. Values never live in this repo.
   - Copy services/jobAccess.mjs to /opt/jobAccess.mjs alongside the service directories.
   Set SUPABASE_URL and SUPABASE_ANON_KEY in the server environment for the
   Studio project. Configure VITE_ASR_URL in the editor.
   - `GEMINI_API_KEY` — engine key for the Gemini binding.
   - Optional: `GEMINI_MODEL` (default `gemini-transcribe-1`).
4. `finch-asr.service` → `/etc/systemd/system/`, enable + start.
5. TLS/reverse proxy: `nginx-asr.conf` → `/etc/nginx/sites-available/asr` and `certbot --nginx -d asr.finchlearn.com`. DNS: `asr.finchlearn.com` A → the VPS, DNS-only.
6. Proof: queue a real voice clip, poll until done, and confirm the returned transcript carries word level timestamps and the job's content hash.
