/**
 * xAPI (Tin Can) packaging (issue #581): a self-contained zip that plays
 * the rendered project video and reports viewing/completion to an LRS.
 *
 * Launch & statement rule (documented, and implemented in the player page):
 * - Reads Tin Can launch parameters from the query string: `endpoint`,
 *   `auth`, `actor`, `registration`, and optional `activity_id`.
 * - When `endpoint` is present, sends xAPI statements using the video
 *   profile verbs:
 *   - `initialized` (http://adlnet.gov/expapi/verbs/initialized)
 *   - `played` (https://w3id.org/xapi/video/verbs/played)
 *   - `paused` (https://w3id.org/xapi/video/verbs/paused)
 *   - `completed` (http://adlnet.gov/expapi/verbs/completed) when the
 *     video ends or once playback passes 95 percent (fallback for
 *     unreliable ended events), with `result: { completion: true, success: true }`.
 * - When no LRS `endpoint` is present, the page simply plays as a plain
 *   video page with no external calls.
 *
 * Package contents are deterministic: fixed activity identifier derived
 * from the project name, no timestamps, no random values, so two builds
 * of the same project diff cleanly.
 */
import { buildZip, type ZipEntryInput } from "./zip.js";
import {
  requireScenes,
  sceneFrameFileName,
  slugifyFilePart,
  xmlEscape,
  type StandaloneVideoInput,
} from "./model.js";

export const XAPI_VIDEO_PATH = "media/video.mp4";
export const XAPI_LAUNCH_PATH = "index.html";
export const XAPI_MANIFEST_PATH = "tincan.xml";

export function xapiPosterPath(input: StandaloneVideoInput): string {
  return `media/${sceneFrameFileName(input.scenes[0], 0)}`;
}

export function xapiPackageFileName(projectName: string): string {
  return `${slugifyFilePart(projectName)}-xapi.zip`;
}

export function xapiActivityId(input: StandaloneVideoInput): string {
  return `https://finchlearn.app/xapi/activities/${slugifyFilePart(input.name)}`;
}

export function xapiManifest(input: StandaloneVideoInput): string {
  const title = xmlEscape(input.name);
  const activityId = xmlEscape(xapiActivityId(input));
  return `<?xml version="1.0" encoding="UTF-8"?>
<tincan xmlns="http://projecttincan.com/tincan.xsd">
  <activities>
    <activity id="${activityId}" type="http://adlnet.gov/expapi/activities/course">
      <name>${title}</name>
      <description lang="en-US">${title}</description>
      <launch lang="en-US">${XAPI_LAUNCH_PATH}</launch>
    </activity>
  </activities>
</tincan>
`;
}

function playerPage(input: StandaloneVideoInput): string {
  const title = xmlEscape(input.name);
  const activityId = JSON.stringify(xapiActivityId(input));
  const activityName = JSON.stringify(input.name);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  html, body { margin: 0; padding: 0; background: #111; height: 100%; }
  body { display: flex; align-items: center; justify-content: center; }
  video { width: 100%; height: 100%; max-height: 100vh; background: #000; }
</style>
</head>
<body>
<video id="lesson" controls playsinline preload="auto" poster="${xapiPosterPath(input)}" src="${XAPI_VIDEO_PATH}"></video>
<script>
"use strict";
// xAPI video-profile reporting: initialized, played, paused, completed
// (on ended or once playback passes 95 percent).
var params = new URLSearchParams(window.location.search);
var endpoint = params.get("endpoint");
var auth = params.get("auth");
var registration = params.get("registration");
var activityId = params.get("activity_id") || ${activityId};
var actor = null;
try {
  var rawActor = params.get("actor");
  if (rawActor) actor = JSON.parse(rawActor);
} catch (e) { actor = null; }

function sendStatement(verbId, verbDisplay, result) {
  if (!endpoint || !actor) return;
  var base = endpoint.charAt(endpoint.length - 1) === "/" ? endpoint : endpoint + "/";
  var stmt = {
    actor: actor,
    verb: { id: verbId, display: { "en-US": verbDisplay } },
    object: {
      objectType: "Activity",
      id: activityId,
      definition: {
        name: { "en-US": ${activityName} },
        type: "https://w3id.org/xapi/video/activity-type/video"
      }
    }
  };
  if (registration) stmt.context = { registration: registration };
  if (result) stmt.result = result;
  var headers = {
    "Content-Type": "application/json",
    "X-Experience-API-Version": "1.0.3"
  };
  if (auth) headers["Authorization"] = auth;
  try {
    fetch(base + "statements", {
      method: "POST",
      headers: headers,
      body: JSON.stringify(stmt),
      keepalive: true
    }).catch(function () {});
  } catch (e) { /* The video keeps playing even if the LRS write fails. */ }
}

var initialized = false;
var completed = false;
function ensureInitialized() {
  if (initialized) return;
  initialized = true;
  sendStatement("http://adlnet.gov/expapi/verbs/initialized", "initialized");
}
function reportComplete() {
  if (completed) return;
  completed = true;
  ensureInitialized();
  sendStatement("http://adlnet.gov/expapi/verbs/completed", "completed", {
    completion: true,
    success: true
  });
}

var video = document.getElementById("lesson");
video.addEventListener("play", function () {
  ensureInitialized();
  sendStatement("https://w3id.org/xapi/video/verbs/played", "played");
});
video.addEventListener("pause", function () {
  if (!video.ended) {
    sendStatement("https://w3id.org/xapi/video/verbs/paused", "paused");
  }
});
video.addEventListener("ended", reportComplete);
video.addEventListener("timeupdate", function () {
  if (video.duration && isFinite(video.duration) && video.currentTime / video.duration >= 0.95) {
    reportComplete();
  }
});
</script>
</body>
</html>
`;
}

/** Build the xAPI (Tin Can) zip bytes for a project and its rendered video. */
export function buildXapiPackage(input: StandaloneVideoInput): Uint8Array {
  requireScenes(input);
  if (!input.videoBytes || input.videoBytes.length === 0) {
    throw new Error("The rendered video is missing. Render the MP4 first, then export xAPI.");
  }
  const encoder = new TextEncoder();
  const entries: ZipEntryInput[] = [
    { name: XAPI_MANIFEST_PATH, data: encoder.encode(xapiManifest(input)) },
    { name: XAPI_LAUNCH_PATH, data: encoder.encode(playerPage(input)) },
    { name: XAPI_VIDEO_PATH, data: input.videoBytes },
    { name: xapiPosterPath(input), data: input.scenes[0].framePng },
  ];
  return buildZip(entries);
}
