/**
 * Root surface resolution (issues #67 and #68).
 *
 * studio.finchlearn.com root route, resolved by session with no redirect
 * flash:
 * - embedded handoff (?embed=finchlearn or a signed handoff token) opens
 *   the editor directly, bypassing both public surfaces;
 * - signed out renders the Landing Page;
 * - signed in renders the Front Page hub (Netflix style swimlanes).
 *
 * Session: the shared Supabase project (same accounts as FinchLearn).
 * The client session persists in this subdomain's storage; full
 * cross-subdomain cookie SSO lands when FinchLearn auth moves to shared
 * .finchlearn.com cookies. Builds without the Supabase env fall back to
 * the local session flag with the same shape.
 */
import { useEffect, useRef, useState } from "react";
import { App } from "./App";
import { ShareReviewPanel } from "./components/ShareReviewPanel";
import { parseShareReviewToken } from "./shareReview";
import { FilmCraftStudioFrame } from "./components/FilmCraftStudioFrame";
import { supabase, currentSession, signIn, signInWithGoogle, signOut, supabaseEnabled } from "./supabase";
import {
  useStudioStore,
  makeStarterProject,
  readProjectLibrary,
  libraryProject,
  removeProjectFromLibrary,
  claimDurableBrowserWork,
  hasGuestDurableWork,
  hydrateDurableStorage,
  hasStoredProject,
  switchAccountScope,
} from "./store";
import {
  accountBindingChanged,
  captureAccountBinding,
  claimBrowserWorkIntoAccount,
  hasGuestBrowserWork,
  quarantineLegacyKeys,
  scopedKeyForUser,
} from "./accountScope";
import {
  decideProjectOpen,
  deleteCloudProject,
  fetchCloudProjectRecord,
  listCloudExports,
  listCloudProjects,
  type CloudExport,
  type CloudProjectSummary,
} from "./cloud";
import {
  handoffRejectMessage,
  resolveEmbed, matchesHandoffAccount,
  type EmbedResolution,
  type HandoffRejectReason,
} from "./embed";

export interface StudioSession {
  userId: string;
  email: string;
}

const SESSION_KEY = "finch-studio-session";
const PROJECTS_KEY = "finch-studio-projects";
const EXPORTS_KEY = "finch-studio-exports";
// Studio #618: hub lists are read from the signed-in account scope only.
const projectsKeyFor = (userId: string) => scopedKeyForUser(PROJECTS_KEY, userId);
const exportsKeyFor = (userId: string) => scopedKeyForUser(EXPORTS_KEY, userId);

export function readSession(): StudioSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as StudioSession) : null;
  } catch {
    return null;
  }
}

/** True for the Supabase auth session storage key (and its user
 * companion), whose cross-tab replacement is an account switch. */
function isAuthStorageKey(key: string | null): boolean {
  return key === null || /(^|[-.])auth-token($|[-.])/.test(key);
}

/** Parse a stored Supabase session value written by another tab.
 * Returns the session, null for a cleared value, or undefined when
 * the value cannot be parsed and the client must be asked instead. */
function parseStoredAuthSession(value: string | null): StudioSession | null | undefined {
  if (value === null) return null;
  try {
    const parsed = JSON.parse(value) as {
      user?: { id?: unknown; email?: unknown };
      currentSession?: { user?: { id?: unknown; email?: unknown } };
    };
    const user = parsed.user ?? parsed.currentSession?.user;
    if (typeof user?.id !== "string" || !user.id) return undefined;
    return {
      userId: user.id,
      email: typeof user.email === "string" ? user.email : "",
    };
  } catch {
    return undefined;
  }
}

function signInLocally(): StudioSession {
  const s: StudioSession = { userId: "local-user", email: "you@finchlearn.com" };
  localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  return s;
}

interface SavedProject {
  id: string;
  name: string;
  updatedAt: string;
}
interface SavedExport {
  id: string;
  name: string;
  savedAt: string;
  downloadUrl?: string;
}

function readList<T>(key: string): T[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]") as T[];
  } catch {
    return [];
  }
}

export function LandingPage({
  onContinue,
  onSignedIn,
}: {
  onContinue: () => void;
  onSignedIn: (s: StudioSession) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const session = await signIn(email.trim(), password);
      onSignedIn({ userId: session.user.id, email: session.user.email ?? email.trim() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign in failed.");
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    setError("");
    try {
      await signInWithGoogle();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Google sign in failed.");
    }
  };

  return (
    <main className="shell landing">
      <header className="landing-nav">
        <div className="landing-brand">
          <img className="brand-mark" src="/finch-mark-64.png" alt="" />
          FinchLearn Studio
        </div>
        <a className="shell-cta secondary" href="#signin">
          Sign in
        </a>
      </header>

      <section className="landing-hero">
        <div className="landing-copy">
          <h1>Make training videos people actually finish.</h1>
          <p className="landing-sub">
            FinchLearn Studio pairs Vyond style ease with the editing basics
            that matter: animated characters that act and speak, real footage,
            clean audio, captions, and exports that keep working forever.
          </p>
          <ul className="landing-checks">
            <li>Paste a script, get a directed video: scenes, dialogue, and lip sync built for you</li>
            <li>39 production voices, from warm basic narration to premium studio voices</li>
            <li>Send finished videos straight into your FinchLearn courses</li>
          </ul>
          <p className="landing-launch">
            Launching with FinchLearn in mid-December 2026.
          </p>
        </div>

        <div className="landing-signin" id="signin">
          <h2>Welcome back</h2>
          <p className="muted">Sign in with your FinchLearn account.</p>
          {supabaseEnabled ? (
            <>
              <button type="button" className="google-btn" onClick={() => void google()}>
                <span className="google-g">G</span> Continue with Google
              </button>
              <div className="signin-divider">
                <span>or</span>
              </div>
              <form
                className="shell-signin landing-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <input
                  type="email"
                  required
                  placeholder="Email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-label="Email"
                />
                <input
                  type="password"
                  required
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-label="Password"
                />
                <button type="submit" className="shell-cta" disabled={busy}>
                  {busy ? "Signing in..." : "Sign In"}
                </button>
                {error && <p className="shell-error">{error}</p>}
              </form>
              <div className="landing-newaccount">
                <strong>New to FinchLearn?</strong> Account sign-up is not
                open yet. Studio accounts arrive with the FinchLearn launch
                in mid-December 2026. Want early access to the beta? Email{" "}
                <a href="mailto:support@finchlearn.com?subject=Studio%20beta%20access">
                  support@finchlearn.com
                </a>{" "}
                and mention Studio.
              </div>
            </>
          ) : (
            <div className="shell-ctas">
              <button type="button" className="shell-cta" onClick={onContinue}>
                Start Creating Free
              </button>
            </div>
          )}
        </div>
      </section>

      <section className="landing-section">
        <h2>How it works</h2>
        <div className="landing-steps">
          <div className="landing-step">
            <strong>1. Write or paste a script</strong>
            Studio builds the scenes, assigns the dialogue, and times every
            line to real narration.
          </div>
          <div className="landing-step">
            <strong>2. Direct your cast</strong>
            Pick characters, actions, and expressions. Add footage, images,
            music, and captions on a simple timeline.
          </div>
          <div className="landing-step">
            <strong>3. Export anywhere</strong>
            MP4 and captions that play forever with no account or
            subscription, or drop the video straight into a FinchLearn
            course.
          </div>
        </div>
      </section>

      <section className="landing-section">
        <h2>Why creators switch</h2>
        <div className="shell-features landing-features">
          <div className="shell-feature">
            <strong>Characters that act</strong>
            A rigged cast with ten actions, switchable expressions, and lip
            sync from your dialogue. No drawing, no stock-photo stiffness.
          </div>
          <div className="shell-feature">
            <strong>Voices that sound human</strong>
            39 production voices built in, basic and premium, generated per
            line and mixed into every export automatically.
          </div>
          <div className="shell-feature">
            <strong>Real editing basics</strong>
            Scenes, a capped timeline, trims, transitions, audio fades,
            volume keyframes, and music that ducks under narration.
          </div>
          <div className="shell-feature">
            <strong>Captions without the chore</strong>
            Caption files from your dialogue in one click, plus a burned-in
            captions option for muted autoplay feeds.
          </div>
          <div className="shell-feature">
            <strong>Made for courses</strong>
            Studio is the video companion to FinchLearn: open it inside a
            course block, finish the video, and it lands in the course.
          </div>
          <div className="shell-feature">
            <strong>Exports that last</strong>
            Your MP4s keep working forever. Cancel, downgrade, walk away:
            published videos never phone home.
          </div>
        </div>
      </section>

      <section className="landing-band">
        <h2>Switch &amp; Keep</h2>
        <div className="landing-band-points">
          <span>Cheaper at every tier than the big animation suites</span>
          <span>Exports run forever, no subscription required to play them</span>
          <span>No expiring AI credits, plain generous allowances</span>
          <span>Your work stays yours: download everything, any time</span>
        </div>
        <p className="muted">
          FinchLearn plans: Community free · Keeper $99/yr · Creator $29/mo ·
          Studio $49/mo. Full details at finchlearn.com.
        </p>
      </section>

      <footer className="landing-footer">
        <span className="landing-footer-brand">
          <img className="brand-mark" src="/finch-mark-64.png" alt="" />
          FinchLearn Studio
        </span>
        <span>
          Questions? <a href="mailto:support@finchlearn.com">support@finchlearn.com</a>
        </span>
      </footer>
    </main>
  );
}

/**
 * Fix wave 2 2026-11-27 (Studio #406): a .shell-cards strip that
 * overflows horizontally AND holds no focusable descendants (an
 * exports strip whose cards are plain text) fails axe
 * scrollable-region-focusable at narrow widths, because keyboard
 * users cannot scroll it. Only in that case the strip itself
 * becomes a focusable labelled region. Strips that fit, or whose
 * cards carry their own buttons/links, stay plain containers
 * (Studio #391: a strip is not a control). The effect re-evaluates
 * on resize and on content changes.
 */
function useShellCardsA11y() {
  useEffect(() => {
    const strips = [...document.querySelectorAll<HTMLElement>(".shell-cards")];
    if (strips.length === 0) return;
    const apply = () => {
      for (const el of strips) {
        const overflow = el.scrollWidth > el.clientWidth + 1;
        const hasFocusable = !!el.querySelector(
          'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
        );
        if (overflow && !hasFocusable) {
          el.tabIndex = 0;
          el.setAttribute("role", "region");
          el.setAttribute("aria-label", el.dataset.stripLabel || "Scrollable list");
        } else {
          el.removeAttribute("tabindex");
          el.removeAttribute("role");
          el.removeAttribute("aria-label");
        }
      }
    };
    apply();
    const ro = new ResizeObserver(apply);
    for (const el of strips) ro.observe(el);
    const mo = new MutationObserver(apply);
    for (const el of strips) mo.observe(el, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  });
}

/**
 * Segment 2 burn-down (Studio #348, #338, #324, #293): the workspace
 * Open buttons already name their project and its edited or saved
 * date, but projects that share a title and a calendar day (the
 * common case for several "Untitled video" projects saved the same
 * day) still collide into one identical accessible name, so screen
 * reader users cannot tell the cards apart. When, and only when, a
 * base label repeats inside one rendered list, append the stable
 * tail of the entry id so every name in the list is distinct.
 * Labels that are already distinct keep their existing wording
 * exactly, and nothing visible changes.
 */
function distinctAriaLabels<T>(
  entries: { key: T; id: string; label: string }[],
): Map<T, string> {
  const counts = new Map<string, number>();
  for (const e of entries) counts.set(e.label, (counts.get(e.label) ?? 0) + 1);
  const used = new Map<string, number>();
  const out = new Map<T, string>();
  for (const e of entries) {
    let label = e.label;
    if ((counts.get(e.label) ?? 0) > 1) {
      const suffix = e.id.length > 6 ? e.id.slice(-6) : e.id;
      label = `${e.label}, ID ${suffix}`;
      const seen = (used.get(label) ?? 0) + 1;
      used.set(label, seen);
      if (seen > 1) label = `${label} (${seen})`;
    }
    out.set(e.key, label);
  }
  return out;
}

export function FrontPage({
  session,
  onOpenEditor,
  onSignOut,
}: {
  session: StudioSession;
  onOpenEditor: (expectedUserId?: string) => void;
  onSignOut: () => void;
}) {
  useShellCardsA11y();
  const listed = readList<SavedProject>(projectsKeyFor(session.userId));
  const localExports = readList<SavedExport>(exportsKeyFor(session.userId));
  const [claimDone, setClaimDone] = useState(false);
  const [guestDurableFound, setGuestDurableFound] = useState(false);
  useEffect(() => {
    let live = true;
    void hasGuestDurableWork().then((found) => {
      if (live && found) setGuestDurableFound(true);
    });
    return () => {
      live = false;
    };
  }, []);
  const canClaimBrowserWork =
    !claimDone &&
    session.userId !== "local-user" &&
    (guestDurableFound || hasGuestBrowserWork());
  const claimBrowserWork = () => {
    // Bind the claim to the account that started it (Studio #626,
    // residual of #618). If the account changes while the durable
    // claim is in flight, the completion must be discarded: bouncing
    // the store scope back to the starting account would surface that
    // account's projects under the newly signed-in account.
    const started = captureAccountBinding();
    claimBrowserWorkIntoAccount(session.userId);
    setClaimDone(true);
    void claimDurableBrowserWork(session.userId).then(() => {
      if (accountBindingChanged(started)) return;
      // Reload in-memory state from this account scope so claimed work
      // is what the hub and editor now hold.
      switchAccountScope(null);
      switchAccountScope(session.userId);
      setRestoreNote("Browser work moved into your account.");
    });
  };
  const current = useStudioStore((s) => s.project);
  const loadProject = useStudioStore((s) => s.loadProject);
  const newProject = useStudioStore((s) => s.newProject);
  // Subscribe so the hub refreshes when IndexedDB hydration completes (#373).
  useStudioStore((s) => s.storageRevision);
  useEffect(() => {
    void hydrateDurableStorage();
  }, []);
  const [cloudProjects, setCloudProjects] = useState<CloudProjectSummary[]>([]);
  const [cloudExports, setCloudExports] = useState<CloudExport[]>([]);
  const [restoreNote, setRestoreNote] = useState("");
  // Project deletion (issue #574): a two-step confirm on the card,
  // then the id is hidden from every list in this hub view.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    // Reset and refetch on every account change: cloud lists fetched for
    // one account must never stay on screen after another signs in (#618).
    setCloudProjects([]);
    setCloudExports([]);
    void listCloudProjects({ expectedUserId: session.userId }).then((rows) => {
      if (live) setCloudProjects(rows);
    });
    void listCloudExports({ expectedUserId: session.userId }).then((rows) => {
      if (live) setCloudExports(rows);
    });
    return () => {
      live = false;
    };
  }, [session.userId]);
  const deleteProject = (p: { id: string; name: string }) => {
    removeProjectFromLibrary(p.id);
    try {
      const kept = readList<SavedProject>(projectsKeyFor(session.userId)).filter(
        (x) => x.id !== p.id,
      );
      localStorage.setItem(projectsKeyFor(session.userId), JSON.stringify(kept));
    } catch {
      // storage unavailable: the in-memory hide below still applies
    }
    setDeletedIds((prev) => new Set(prev).add(p.id));
    setConfirmDeleteId(null);
    if (p.id === current.id) newProject();
    setRestoreNote(`Deleted "${p.name}".`);
    void deleteCloudProject(p.id, { expectedUserId: session.userId });
  };
  // Studio #634: Delete is destructive and subordinate, never the
  // solid lavender primary fill Open carries. The danger-outline
  // classes below (studio.css) paint it transparent with the danger
  // token, matching the established .danger-zone treatment. The
  // two-step confirm itself is the #574 flow verified for #634:
  // the first click only arms this inline confirm, the second click
  // ("Delete project") is what actually deletes, and there is no
  // undo after it, which the confirm copy states plainly.
  const deleteControls = (p: { id: string; name: string }) =>
    confirmDeleteId === p.id ? (
      <span>
        <span>Delete this project? This cannot be undone.</span>{" "}
        <button
          type="button"
          className="shell-card-delete"
          onClick={() => deleteProject(p)}
        >
          Delete project
        </button>{" "}
        <button
          type="button"
          className="shell-card-cancel"
          onClick={() => setConfirmDeleteId(null)}
        >
          Cancel
        </button>
      </span>
    ) : (
      <button
        type="button"
        className="shell-card-delete"
        aria-label={`Delete ${p.name}`}
        onClick={() => setConfirmDeleteId(p.id)}
      >
        Delete
      </button>
    );
  const library = readProjectLibrary();
  const currentEntry = library.find((e) => e.project.id === current.id);
  const projects: SavedProject[] = [
    {
      id: current.id,
      name: current.name,
      updatedAt: currentEntry?.updatedAt ?? new Date().toISOString(),
    },
    ...library
      .filter((e) => e.project.id !== current.id)
      .map((e) => ({ id: e.project.id, name: e.project.name, updatedAt: e.updatedAt })),
    ...listed.filter(
      (p) => p.id !== current.id && !library.some((e) => e.project.id === p.id),
    ),
  ];
  const openLocalProject = (id: string) => {
    // Bind the open to the account that started it (Studio #618).
    // Root also checks the expected user before entering the editor,
    // so a stale hub closure cannot land the previous account
    // project under the new identity.
    const started = captureAccountBinding();
    if (id === current.id) {
      if (!accountBindingChanged(started)) onOpenEditor(session.userId);
      return;
    }
    const data = libraryProject(id);
    if (data) {
      // Opening is a load, not an edit (Studio #618): it must not mark
      // the project dirty or overwrite a newer cloud copy.
      const loaded = loadProject(data, {
        source: "open",
        expectedGeneration: started.generation,
      });
      if (loaded) onOpenEditor(session.userId);
    } else {
      setRestoreNote("That project is not stored on this device. Check the cloud list below.");
    }
  };
  // Reconcile local and cloud revisions before opening (Studio #618):
  // a newer cloud copy replaces the stale local card, and a true
  // conflict shows both choices instead of hiding the cloud row.
  const cloudById = new Map(cloudProjects.map((cp) => [cp.id, cp]));
  const decisionFor = (p: SavedProject) => {
    const cloud = cloudById.get(p.id);
    if (!cloud) return "local" as const;
    const entry = library.find((e) => e.project.id === p.id);
    return decideProjectOpen({
      localUpdatedAt: p.updatedAt,
      localCloudBaseUpdatedAt: entry?.cloudUpdatedAt ?? null,
      cloudUpdatedAt: cloud.updatedAt,
    });
  };
  const visibleProjects = projects.filter(
    (p) => !deletedIds.has(p.id) && decisionFor(p) !== "cloud",
  );
  const cloudOnlyProjects = cloudProjects.filter(
    (cp) =>
      !deletedIds.has(cp.id) &&
      (!projects.some((p) => p.id === cp.id) ||
        decisionFor(projects.find((p) => p.id === cp.id)!) === "cloud"),
  );
  const exportsList: SavedExport[] = [
    ...localExports,
    ...cloudExports
      .filter((ce) => !localExports.some((le) => le.name === ce.name && le.savedAt.slice(0, 10) === ce.savedAt.slice(0, 10)))
      .map((ce) => ({ id: ce.id, name: ce.name, savedAt: ce.savedAt })),
  ];
  const projectOpenLabels = distinctAriaLabels([
    ...projects.map((p) => ({
      key: p,
      id: p.id,
      label: `Open ${p.name} (edited ${new Date(p.updatedAt).toLocaleDateString()})`,
    })),
    ...cloudOnlyProjects.map((p) => ({
      key: p,
      id: p.id,
      label: `Open ${p.name} (saved ${new Date(p.updatedAt).toLocaleDateString()})`,
    })),
  ]);
  const exportDownloadLabels = distinctAriaLabels(
    exportsList
      .filter((e) => e.downloadUrl)
      .map((e) => ({
        key: e,
        id: e.id,
        label: `Download ${e.name} (saved ${new Date(e.savedAt).toLocaleDateString()})`,
      })),
  );
  const openCloudProject = async (id: string) => {
    const started = captureAccountBinding();
    setRestoreNote("Loading from your library…");
    const record = await fetchCloudProjectRecord(id, {
      expectedUserId: session.userId,
    });
    // An account change while the cloud read was in flight must not open
    // the previous account's project in the new account's scope (#618).
    if (accountBindingChanged(started)) return;
    if (record) {
      const loaded = loadProject(record.project, {
        source: "open",
        cloudUpdatedAt: record.updatedAt,
        expectedGeneration: started.generation,
      });
      if (loaded) onOpenEditor(session.userId);
    } else {
      setRestoreNote("That project could not be loaded. It may have been removed.");
    }
  };
  // Issue #283: entering the editor alone reopened whatever project
  // the store had restored from autosave, so starting a new project
  // must run the store action (same one the editor TopBar uses)
  // before opening the editor.
  const startNewProject = () => {
    newProject();
    onOpenEditor(session.userId);
  };
  return (
    <main className="shell">
      <header className="shell-header">
        <div>
          <h1>Welcome back</h1>
          <p className="shell-empty">Pick up where you left off.</p>
        </div>
        <div className="shell-account">
          {/* Studio #635: creation leads the hub. New Project lives in
              the header so it is reachable at phone widths without
              scrolling past the whole Continue Editing list. */}
          <button type="button" className="shell-cta" onClick={startNewProject}>
            New Project
          </button>
          <span className="shell-empty">{session.email}</span>
          <button type="button" className="shell-signout" onClick={onSignOut}>Sign out</button>
        </div>
      </header>
      {canClaimBrowserWork && (
        <section className="shell-lane">
          <p className="shell-empty">
            Work saved in this browser outside your account was found. It is
            not shown in your account unless you move it here.
          </p>
          <button type="button" className="shell-cta secondary" onClick={claimBrowserWork}>
            Move browser work into my account
          </button>
        </section>
      )}
      <section className="shell-lane">
        <h2>Continue Editing</h2>
        {visibleProjects.length === 0 ? (
          <p className="shell-empty">No projects yet. Start your first video.</p>
        ) : (
          <div className="shell-cards" data-strip-label="Continue editing projects">
            {visibleProjects.map((p) => (
              <div className="shell-card" key={p.id}>
                <div className="shell-card-thumb" aria-hidden="true">{p.name.trim().charAt(0).toUpperCase() || "\u{1F3AC}"}</div>
                <h3 className="shell-card-title">{p.name} <span className="sr-only">(edited {new Date(p.updatedAt).toLocaleDateString()})</span></h3>
                <div className="shell-empty">Edited {new Date(p.updatedAt).toLocaleDateString()}</div>
                {decisionFor(p) === "conflict" && (
                  <div className="shell-empty">
                    A newer cloud version also exists. Choose which copy to open.
                  </div>
                )}
                <button
                  type="button"
                  aria-label={projectOpenLabels.get(p) ?? `Open ${p.name} (edited ${new Date(p.updatedAt).toLocaleDateString()})`}
                  onClick={() => openLocalProject(p.id)}
                >
                  {decisionFor(p) === "conflict" ? "Open local copy" : "Open"}
                </button>{" "}
                {decisionFor(p) === "conflict" && (
                  <>
                    <button type="button" onClick={() => void openCloudProject(p.id)}>
                      Open cloud version
                    </button>{" "}
                  </>
                )}
                {deleteControls(p)}
              </div>
            ))}
            {cloudOnlyProjects.map((p) => (
              <div className="shell-card" key={p.id}>
                <div className="shell-card-thumb" aria-hidden="true">{p.name.trim().charAt(0).toUpperCase() || "\u{1F3AC}"}</div>
                <h3 className="shell-card-title">{p.name} <span className="sr-only">(cloud project, saved {new Date(p.updatedAt).toLocaleDateString()})</span></h3>
                <div className="shell-empty">
                  <span className="shell-badge">Cloud</span> Saved {new Date(p.updatedAt).toLocaleDateString()}
                </div>
                <button
                  type="button"
                  aria-label={projectOpenLabels.get(p) ?? `Open ${p.name} (saved ${new Date(p.updatedAt).toLocaleDateString()})`}
                  onClick={() => void openCloudProject(p.id)}
                >
                  Open
                </button>{" "}
                {deleteControls(p)}
              </div>
            ))}
          </div>
        )}
        {restoreNote && <p className="shell-empty">{restoreNote}</p>}
        <div className="shell-ctas">
          {/* FinchVideo Advanced entry (issue #563): visible hub link
              to the studio-next workspace, named with the FinchVideo
              name so it can be found without knowing the URL. */}
          <a className="shell-cta secondary" href="/studio-next">
            FinchVideo Advanced
          </a>
        </div>
      </section>
      <section className="shell-lane">
        <h2>Recent Exports</h2>
        {exportsList.length === 0 ? (
          <p className="shell-empty">Finished videos you save to your media library will show up here.</p>
        ) : (
          <div className="shell-cards" data-strip-label="Recent exports">
            {exportsList.map((e) => (
              <div className="shell-card" key={e.id}>
                <div className="shell-card-thumb" aria-hidden="true">{e.name.trim().charAt(0).toUpperCase() || "\u{1F3AC}"}</div>
                <h3 className="shell-card-title">{e.name} <span className="sr-only">(export, saved {new Date(e.savedAt).toLocaleDateString()})</span></h3>
                <div className="shell-empty">Saved {new Date(e.savedAt).toLocaleDateString()}</div>
                {e.downloadUrl && (
                  <a
                    href={e.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={exportDownloadLabels.get(e) ?? `Download ${e.name} (saved ${new Date(e.savedAt).toLocaleDateString()})`}
                  >
                    Download
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

/**
 * External reviewer landing for a share review link (Studio #621):
 * origin/?review=<token>. Reviewers have no account, so this renders
 * before the landing and hub surfaces. Owner controls never render
 * here; the panel runs in token mode and can only list and post
 * timestamped comments through the token RPCs.
 */
export function ShareReviewerPage({ token }: { token: string }) {
  return (
    <main className="share-review-page">
      <h1>Review comments</h1>
      <p className="muted">
        You were invited to review this video. Leave timestamped comments
        below. No account is needed.
      </p>
      <ShareReviewPanel reviewToken={token} canManageShare={false} />
      <p>
        <a href="/">Open FinchLearn Studio</a>
      </p>
    </main>
  );
}

/** Error surface for a handoff that failed verification (issue #49).
 * Fail closed: no editor, no project, just plain guidance. */
export function EmbedError({ reason }: { reason: HandoffRejectReason }) {
  return (
    <main className="shell">
      <h1>This course link did not check out</h1>
      <p className="shell-empty">{handoffRejectMessage(reason)}</p>
    </main>
  );
}

export function Root() {
  const [resolution, setResolution] = useState<EmbedResolution | null>(null);
  const [session, setSession] = useState<StudioSession | null>(() =>
    supabaseEnabled ? null : readSession(),
  );
  const [sessionResolved, setSessionResolved] = useState(!supabaseEnabled);
  const [inEditor, setInEditor] = useState(false);
  const sessionRef = useRef<StudioSession | null>(session);
  const resolutionRef = useRef(resolution);
  resolutionRef.current = resolution;
  // Studio #618: every session change first switches browser
  // persistence to that verified account (or guest on sign-out),
  // clearing the previous account in-memory state and pending writes.
  const applySession = (next: StudioSession | null) => {
    switchAccountScope(next?.userId ?? null);
    sessionRef.current = next;
    setSession(next);
    setSessionResolved(true);
  };

  // Embed resolution (issue #49): a signed handoff is verified before
  // anything opens. Legacy ?embed=<objectId> keeps its local bridge.
  useEffect(() => {
    let live = true;
    quarantineLegacyKeys();
    void resolveEmbed(window.location.search).then(async (resolved) => {
      if (!live) return;
      const isEmbed = resolved.kind === "handoff" || resolved.kind === "legacy";
      // Hydrate durable IndexedDB storage (active project, project library,
      // custom characters) before leaving the loading state so reopened
      // projects and saved characters are present immediately (issue #373).
      await hydrateDurableStorage({ skipProject: isEmbed });
      if (!live) return;
      if (resolved.kind === "handoff") {
        const { context } = resolved;
        try {
          const user = (await supabase?.auth.getUser())?.data.user;
          if (!matchesHandoffAccount(context, user?.id)) throw new Error();
          const record = context.mode === "edit" && context.projectId
            ? await fetchCloudProjectRecord(context.projectId) : null;
          const project = record?.project ?? null;
          if (context.mode === "edit" && (!project || project.id !== context.projectId)) throw new Error();
          if (!live) return;
          switchAccountScope(context.userId);
          const state = useStudioStore.getState();
          if (project) {
            state.loadProject(project, { source: "open", cloudUpdatedAt: record?.updatedAt ?? null });
          } else state.newProject();
          state.setEmbedContext(context);
        } catch {
          if (live) setResolution({ kind: "invalid", reason: "account_access" });
          return;
        }
        if (live) setInEditor(true);
      } else if (resolved.kind === "legacy") {
        setInEditor(true);
      }
      if (live) setResolution(resolved);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (resolution?.kind !== "handoff" || !supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!matchesHandoffAccount(resolution.context, next?.user.id)) {
        useStudioStore.getState().setEmbedContext(null);
        setResolution({ kind: "invalid", reason: "account_access" });
      }
    });
    return () => data.subscription.unsubscribe();
  }, [resolution]);

  const embedded = resolution?.kind === "handoff" || resolution?.kind === "legacy";

  // First run seeding: a brand new user (nothing stored, not embedded)
  // starts from the friendly starter scene instead of a blank canvas.
  useEffect(() => {
    if (resolution === null || embedded || !sessionResolved || !session) return;
    try {
      const fresh = new URLSearchParams(window.location.search).has("fresh");
      if (!fresh && hasStoredProject()) return;
      const state = useStudioStore.getState();
      const p = state.project;
      if (
        p.name === "Untitled video" &&
        p.scenes.length === 1 &&
        (p.scenes[0]?.objects.length ?? 0) === 0
      ) {
        state.loadProject(makeStarterProject("Untitled video"), { source: "open" });
      }
    } catch {
      // Storage unavailable: leave the blank project.
    }
  }, [resolution, embedded, sessionResolved, session]);
  // (Embedded opens never seed: a legacy open loads its stashed project,
  // a handoff open starts fresh in create mode or reopens the bound
  // project in edit mode.)

  useEffect(() => {
    let live = true;
    let recheckSeq = 0;
    // One entry point for every externally observed session change
    // (Studio #618). The Supabase client only broadcasts auth changes
    // made through a client in another tab; a stored session replaced
    // in another tab, or a cookie session changed while this tab was
    // hidden, produces no onAuthStateChange here. Without the storage
    // and focus rechecks below, this tab kept presenting and
    // persisting the previous account project under the new stored
    // identity, which is exactly the pending-open race.
    const applyExternalSession = (next: StudioSession | null) => {
      setSessionResolved(true);
      const nextId = next?.userId ?? null;
      const currentResolution = resolutionRef.current;
      if (currentResolution?.kind === "handoff") {
        if (nextId !== currentResolution.context.userId) {
          useStudioStore.getState().setEmbedContext(null);
          setResolution({ kind: "invalid", reason: "account_access" });
        }
        return;
      }
      if (nextId === (sessionRef.current?.userId ?? null)) {
        if (next && sessionRef.current && next.email !== sessionRef.current.email) {
          sessionRef.current = next;
          setSession(next);
        }
        return;
      }
      setInEditor(false);
      applySession(next);
    };
    const recheckSession = async () => {
      const seq = ++recheckSeq;
      if (!supabaseEnabled) {
        applyExternalSession(readSession());
        return;
      }
      let s;
      try {
        s = await currentSession();
      } catch {
        // A failed recheck proves nothing about identity; keep the
        // current scope rather than guessing a sign-out.
        return;
      }
      if (!live || seq !== recheckSeq) return;
      applyExternalSession(s ? { userId: s.user.id, email: s.user.email ?? "" } : null);
    };
    if (supabaseEnabled) {
      void recheckSession();
    }
    const authSub = supabaseEnabled
      ? supabase?.auth.onAuthStateChange((_event, next) => {
          applyExternalSession(
            next ? { userId: next.user.id, email: next.user.email ?? "" } : null,
          );
        })
      : null;
    const onStorage = (event: StorageEvent) => {
      if (supabaseEnabled) {
        if (!isAuthStorageKey(event.key)) return;
        const parsed = parseStoredAuthSession(event.newValue);
        // Apply the stored identity synchronously so a pending open
        // or export completion cannot land in between, then confirm
        // with the client.
        if (parsed !== undefined) applyExternalSession(parsed);
      } else if (event.key !== SESSION_KEY && event.key !== null) {
        return;
      }
      void recheckSession();
    };
    const onFocus = () => {
      void recheckSession();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void recheckSession();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      live = false;
      authSub?.data.subscription.unsubscribe();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // applySession is stable in effect terms: it only sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (resolution?.kind === "invalid") {
    return <EmbedError reason={resolution.reason} />;
  }
  if (resolution === null) {
    // Resolving the surface (session or handoff) with no flash of the
    // wrong one, per the #67 no-flash rule.
    return (
      <main className="shell">
        <p className="shell-empty">Opening Studio...</p>
      </main>
    );
  }
  // Studio-next (issue #526): the parallel FilmCraft workspace on
  // its own route. The existing surfaces below are untouched; this
  // branch only adds a route that did not exist before.
  const studioNext =
    typeof window !== "undefined" &&
    (window.location.pathname === "/studio-next" ||
      new URLSearchParams(window.location.search).has("studio-next"));
  const reviewToken =
    typeof window !== "undefined"
      ? parseShareReviewToken(window.location.search)
      : null;
  if (reviewToken && !studioNext && !embedded) {
    return <ShareReviewerPage token={reviewToken} />;
  }
  if (studioNext) {
    const embedContext = resolution?.kind === "handoff" ? resolution.context : null;
    const handoffUserId = embedContext?.userId ?? null;
    if (supabaseEnabled && !sessionResolved && !handoffUserId) {
      return (
        <main className="shell">
          <p className="shell-empty">Opening Studio...</p>
        </main>
      );
    }
    // The Advanced workspace keeps its own NleState model and has no
    // VideoProject import path, so an edit handoff cannot initialize
    // from the bound project. Fail closed instead of opening the
    // account's last Advanced workspace and returning it under the
    // handoff's project id (Studio #617).
    if (embedContext?.mode === "edit") {
      return <EmbedError reason="unsupported_surface" />;
    }
    const advancedUserId = handoffUserId ?? session?.userId ?? null;
    return (
      <FilmCraftStudioFrame
        key={embedContext ? `handoff-${embedContext.nonce}` : advancedUserId ?? "guest"}
        persistKey={
          embedContext
            ? null
            : scopedKeyForUser("finch-studio.studio-next.project.v1", advancedUserId)
        }
        ownerId={advancedUserId ?? "guest"}
        embedContext={embedContext}
      />
    );
  }
  if (embedded || inEditor) return <App />;
  if (!session) {
    return (
      <LandingPage
        onContinue={() => applySession(signInLocally())}
        onSignedIn={(s) => applySession(s)}
      />
    );
  }
  return (
    <FrontPage
      session={session}
      onOpenEditor={(expectedUserId) => {
        // A hub closure from the previous account must not enter the
        // editor after a switch (Studio #618).
        if (expectedUserId && sessionRef.current?.userId !== expectedUserId) return;
        setInEditor(true);
      }}
      onSignOut={() => {
        // Clear account-bound state first, then end the session.
        switchAccountScope(null);
        setInEditor(false);
        void signOut();
        try {
          localStorage.removeItem(SESSION_KEY);
        } catch {
          // ignore
        }
        sessionRef.current = null;
        setSession(null);
      }}
    />
  );
}
