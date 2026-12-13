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
import { useEffect, useState } from "react";
import { App } from "./App";
import { FilmCraftStudioFrame } from "./components/FilmCraftStudioFrame";
import { currentSession, signIn, signInWithGoogle, signOut, supabaseEnabled } from "./supabase";
import {
  useStudioStore,
  makeStarterProject,
  readProjectLibrary,
  libraryProject,
  removeProjectFromLibrary,
  hydrateDurableStorage,
  hasStoredProject,
} from "./store";
import {
  deleteCloudProject,
  fetchCloudProject,
  listCloudExports,
  listCloudProjects,
  type CloudExport,
  type CloudProjectSummary,
} from "./cloud";
import {
  handoffRejectMessage,
  resolveEmbed,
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

export function readSession(): StudioSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as StudioSession) : null;
  } catch {
    return null;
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
        <div className="landing-brand">🎬 FinchLearn Studio</div>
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
        <span>🎬 FinchLearn Studio</span>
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
  onOpenEditor: () => void;
  onSignOut: () => void;
}) {
  useShellCardsA11y();
  const listed = readList<SavedProject>(PROJECTS_KEY);
  const localExports = readList<SavedExport>(EXPORTS_KEY);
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
    void listCloudProjects().then((rows) => {
      if (live) setCloudProjects(rows);
    });
    void listCloudExports().then((rows) => {
      if (live) setCloudExports(rows);
    });
    return () => {
      live = false;
    };
  }, []);
  const deleteProject = (p: { id: string; name: string }) => {
    removeProjectFromLibrary(p.id);
    try {
      const kept = readList<SavedProject>(PROJECTS_KEY).filter((x) => x.id !== p.id);
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(kept));
    } catch {
      // storage unavailable: the in-memory hide below still applies
    }
    setDeletedIds((prev) => new Set(prev).add(p.id));
    setConfirmDeleteId(null);
    if (p.id === current.id) newProject();
    setRestoreNote(`Deleted "${p.name}".`);
    void deleteCloudProject(p.id);
  };
  const deleteControls = (p: { id: string; name: string }) =>
    confirmDeleteId === p.id ? (
      <span>
        <span>Delete this project? This cannot be undone.</span>{" "}
        <button type="button" onClick={() => deleteProject(p)}>
          Delete project
        </button>{" "}
        <button type="button" onClick={() => setConfirmDeleteId(null)}>
          Cancel
        </button>
      </span>
    ) : (
      <button
        type="button"
        aria-label={`Delete ${p.name}`}
        onClick={() => setConfirmDeleteId(p.id)}
      >
        Delete
      </button>
    );
  const library = readProjectLibrary();
  const projects: SavedProject[] = [
    { id: current.id, name: current.name, updatedAt: new Date().toISOString() },
    ...library
      .filter((e) => e.project.id !== current.id)
      .map((e) => ({ id: e.project.id, name: e.project.name, updatedAt: e.updatedAt })),
    ...listed.filter(
      (p) => p.id !== current.id && !library.some((e) => e.project.id === p.id),
    ),
  ];
  const openLocalProject = (id: string) => {
    if (id === current.id) {
      onOpenEditor();
      return;
    }
    const data = libraryProject(id);
    if (data) {
      loadProject(data);
      onOpenEditor();
    } else {
      setRestoreNote("That project is not stored on this device. Check the cloud list below.");
    }
  };
  const visibleProjects = projects.filter((p) => !deletedIds.has(p.id));
  const cloudOnlyProjects = cloudProjects.filter(
    (cp) => !projects.some((p) => p.id === cp.id) && !deletedIds.has(cp.id),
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
    setRestoreNote("Loading from your library…");
    const data = await fetchCloudProject(id);
    if (data) {
      loadProject(data);
      onOpenEditor();
    } else {
      setRestoreNote("That project could not be loaded. It may have been removed.");
    }
  };
  return (
    <main className="shell">
      <header className="shell-header">
        <div>
          <h1>Welcome back</h1>
          <p className="shell-empty">Pick up where you left off.</p>
        </div>
        <div className="shell-account">
          <span className="shell-empty">{session.email}</span>
          <button type="button" className="shell-signout" onClick={onSignOut}>Sign out</button>
        </div>
      </header>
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
                <button
                  type="button"
                  aria-label={projectOpenLabels.get(p) ?? `Open ${p.name} (edited ${new Date(p.updatedAt).toLocaleDateString()})`}
                  onClick={() => openLocalProject(p.id)}
                >
                  Open
                </button>{" "}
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
          <button
            type="button"
            className="shell-cta"
            onClick={() => {
              // Issue #283: entering the editor alone reopened whatever
              // project the store had restored from autosave, so the hub
              // New Project button must actually start a new project
              // (same store action the editor TopBar uses) before opening.
              newProject();
              onOpenEditor();
            }}
          >
            New Project
          </button>
        </div>
      </section>
      <section className="shell-lane">
        <div className="shell-lane-head">
          <h2>Templates</h2>
          <span className="shell-badge-soon">Coming soon</span>
        </div>
        <p className="shell-empty">No templates yet. Saved scene groups and starter templates will appear here.</p>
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
  const [inEditor, setInEditor] = useState(false);

  // Embed resolution (issue #49): a signed handoff is verified before
  // anything opens. Legacy ?embed=<objectId> keeps its local bridge.
  useEffect(() => {
    let live = true;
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
        const state = useStudioStore.getState();
        state.setEmbedContext(context);
        try {
          const openedKey = `finch-studio.embed-opened.${context.nonce}`;
          if (!sessionStorage.getItem(openedKey)) {
            sessionStorage.setItem(openedKey, "1");
            if (context.mode === "create") {
              state.newProject();
            } else if (context.projectId) {
              // Edit again: reopen the same project. The cloud copy is
              // the durable one; a local copy with the same id is the
              // fallback, and if neither exists the editor still opens
              // bound to the block so the work is never lost.
              const cloud = await fetchCloudProject(context.projectId);
              if (cloud) useStudioStore.getState().loadProject(cloud);
            }
          }
        } catch {
          // Storage unavailable: the verified context still stands.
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

  const embedded = resolution?.kind === "handoff" || resolution?.kind === "legacy";

  // First run seeding: a brand new user (nothing stored, not embedded)
  // starts from the friendly starter scene instead of a blank canvas.
  useEffect(() => {
    if (resolution === null || embedded) return;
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
        state.loadProject(makeStarterProject("Untitled video"));
      }
    } catch {
      // Storage unavailable: leave the blank project.
    }
  }, [resolution, embedded]);
  // (Embedded opens never seed: a legacy open loads its stashed project,
  // a handoff open starts fresh in create mode or reopens the bound
  // project in edit mode.)

  useEffect(() => {
    if (!supabaseEnabled) return;
    let live = true;
    void currentSession().then((s) => {
      if (live && s) {
        setSession({ userId: s.user.id, email: s.user.email ?? "" });
      }
    });
    return () => {
      live = false;
    };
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
  if (studioNext) {
    return (
      <FilmCraftStudioFrame
        embedContext={resolution?.kind === "handoff" ? resolution.context : null}
      />
    );
  }
  if (embedded || inEditor) return <App />;
  if (!session) {
    return (
      <LandingPage
        onContinue={() => setSession(signInLocally())}
        onSignedIn={(s) => setSession(s)}
      />
    );
  }
  return (
    <FrontPage
      session={session}
      onOpenEditor={() => setInEditor(true)}
      onSignOut={() => {
        void signOut();
        try {
          localStorage.removeItem(SESSION_KEY);
        } catch {
          // ignore
        }
        setSession(null);
      }}
    />
  );
}
