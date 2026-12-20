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
 * - The launch actor is normalized before use (issue #583): SCORM Cloud
 *   sends the legacy TinCan serialization (name and account as arrays,
 *   account keys accountServiceHomePage and accountName), which a valid
 *   xAPI 1.0.3 Agent cannot carry, so the player unwraps the arrays and
 *   maps the legacy account keys to homePage and name. An already valid
 *   actor passes through unchanged.
 * - LRS failures are surfaced, never swallowed: a non-2xx response, a
 *   network failure, or a missing or invalid launch actor is logged to
 *   the console and shown in the player status banner. The video keeps
 *   playing either way.
 *
 * Package contents are deterministic: fixed activity identifier derived
 * from the project name, no timestamps, no random values, so two builds
 * of the same project diff cleanly.
 */
import { buildZip, type ZipEntryInput } from "./zip.js";
import {
  requireScenes,
  sceneFrameFileName,
  serializeForInlineScript,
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
  // Issue #619: author-controlled values in the inline script are
  // serialized for the HTML script context, not plain JSON.
  const activityId = serializeForInlineScript(xapiActivityId(input));
  const activityName = serializeForInlineScript(input.name);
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
  #xapi-status { position: fixed; left: 16px; right: 16px; bottom: 16px; background: #7f1d1d; color: #fff; padding: 12px 16px; border-radius: 8px; font: 14px/1.4 system-ui, sans-serif; }
  #xapi-status[hidden] { display: none; }
</style>
</head>
<body>
<video id="lesson" controls playsinline preload="auto" poster="${xapiPosterPath(input)}" src="${XAPI_VIDEO_PATH}"></video>
<div id="xapi-status" role="alert" hidden></div>
<script>
"use strict";
// xAPI video-profile reporting: initialized, played, paused, completed
// (on ended or once playback passes 95 percent).
var params = new URLSearchParams(window.location.search);
var endpoint = params.get("endpoint");
var auth = params.get("auth");
var registration = params.get("registration");
var activityId = params.get("activity_id") || ${activityId};
// SCORM Cloud sends the legacy TinCan actor serialization: name and
// mbox as arrays, account as an array keyed accountServiceHomePage and
// accountName. A valid xAPI 1.0.3 Agent needs plain strings and an
// account object keyed homePage and name, so normalize before sending.
// An already valid actor passes through unchanged.
function firstNonEmptyString(value) {
  if (typeof value === "string") return value || null;
  if (Array.isArray(value)) {
    for (var i = 0; i < value.length; i++) {
      if (typeof value[i] === "string" && value[i]) return value[i];
    }
  }
  return null;
}
function normalizeActor(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  var normalized = {};
  Object.keys(raw).forEach(function (key) { normalized[key] = raw[key]; });
  var name = firstNonEmptyString(raw.name);
  if (name) normalized.name = name; else delete normalized.name;
  ["mbox", "openid", "mbox_sha1sum"].forEach(function (field) {
    var value = firstNonEmptyString(raw[field]);
    if (value) normalized[field] = value; else delete normalized[field];
  });
  var candidate = Array.isArray(raw.account)
    ? raw.account.filter(function (entry) {
        return entry && typeof entry === "object" && !Array.isArray(entry);
      })[0]
    : raw.account;
  var account = null;
  if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
    var homePage = firstNonEmptyString(candidate.homePage) ||
      firstNonEmptyString(candidate.accountServiceHomePage);
    var accountName = firstNonEmptyString(candidate.name) ||
      firstNonEmptyString(candidate.accountName);
    if (homePage && accountName) account = { homePage: homePage, name: accountName };
  }
  if (account) normalized.account = account; else delete normalized.account;
  var hasMember = Array.isArray(raw.member) && raw.member.length > 0;
  if (!normalized.name && !normalized.mbox && !normalized.openid &&
      !normalized.mbox_sha1sum && !normalized.account && !hasMember) return null;
  return normalized;
}
var actor = null;
try {
  var rawActor = params.get("actor");
  if (rawActor) actor = normalizeActor(JSON.parse(rawActor));
} catch (e) { actor = null; }

// Reporting failures are surfaced in the console and in a visible
// banner, never swallowed. The video keeps playing either way.
function reportReportingError(message, detail) {
  if (typeof console !== "undefined" && console.error) {
    console.error("[xAPI] " + message + (detail ? " " + detail : ""));
  }
  try {
    var status = document.getElementById("xapi-status");
    if (status) {
      status.textContent = message;
      status.hidden = false;
    }
  } catch (e) { /* The console already carries the error. */ }
}
if (endpoint && !actor) {
  reportReportingError(
    "Progress reporting is unavailable: the launch actor is missing or invalid."
  );
}

function sendStatement(verbId, verbDisplay, result) {
  if (!endpoint) return;
  if (!actor) return; // Already surfaced at launch above.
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
    }).then(function (res) {
      if (res && res.ok) return;
      var message = "Progress reporting failed: the LRS rejected the " +
        verbDisplay + " statement (HTTP " + (res ? res.status : "unknown") + ").";
      if (res && typeof res.text === "function") {
        res.text().then(function (body) {
          reportReportingError(message, body ? String(body).slice(0, 500) : "");
        }).catch(function () { reportReportingError(message); });
      } else {
        reportReportingError(message);
      }
    }).catch(function (err) {
      reportReportingError(
        "Progress reporting failed: the " + verbDisplay +
          " statement could not reach the LRS.",
        err && err.message ? err.message : String(err)
      );
    });
  } catch (e) {
    reportReportingError(
      "Progress reporting failed: the " + verbDisplay +
        " statement could not reach the LRS.",
      e && e.message ? e.message : String(e)
    );
  }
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
