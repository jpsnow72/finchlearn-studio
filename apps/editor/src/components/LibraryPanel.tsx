/**
 * LibraryPanel: project persistence and snapshots (issues #6, #62, #373).
 * Snapshots are named, non destructive copies of the whole project kept
 * in durable browser storage (IndexedDB + localStorage mirror); the
 * project itself autosaves continuously and can be downloaded or imported
 * as JSON. If storage pressure prevents persisting a snapshot, the UI
 * reports clearly that the work is not safely saved instead of confirming
 * a save.
 */
import { useEffect, useRef, useState } from "react";
import type { VideoProject } from "@finch-studio/core";
import { useStudioStore } from "../store";
import { durableKvAvailable, idbGet, idbPut } from "../localDb";
import { scopedKey } from "../accountScope";
import { validateImportedProject } from "../richText";

interface Snapshot {
  id: string;
  name: string;
  at: string;
  project: VideoProject;
  /** True when storage pressure forced this snapshot into memory only. */
  sessionOnly?: boolean;
}

const LS_KEY = "finch-studio.snapshots";
// Studio #618: snapshots are account scoped.
const snapshotsKey = () => scopedKey(LS_KEY);

function loadSnapshots(): Snapshot[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(snapshotsKey()) ?? "[]") as Snapshot[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function persistSnapshotsDurable(next: Snapshot[]): Promise<boolean> {
  const clean = next.map(({ sessionOnly: _omit, ...rest }) => rest);
  let lsOk = false;
  try {
    localStorage.setItem(snapshotsKey(), JSON.stringify(clean));
    lsOk = true;
  } catch {
    lsOk = false;
  }
  const idbOk = await idbPut(snapshotsKey(), clean);
  if (!lsOk && idbOk) {
    // Drop any stale smaller localStorage snapshot list now that IndexedDB
    // holds the authoritative copy.
    try {
      localStorage.removeItem(snapshotsKey());
    } catch {
      // ignore
    }
  }
  return lsOk || idbOk;
}

export function LibraryPanel() {
  const project = useStudioStore((s) => s.project);
  const loadProject = useStudioStore((s) => s.loadProject);
  const [snaps, setSnaps] = useState<Snapshot[]>(loadSnapshots);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [noteIsWarning, setNoteIsWarning] = useState(false);
  const mutatedRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!durableKvAvailable()) return;
    let live = true;
    void idbGet<Snapshot[]>(snapshotsKey()).then((stored) => {
      if (!live || mutatedRef.current) return;
      if (Array.isArray(stored)) {
        setSnaps(stored);
      } else {
        const local = loadSnapshots();
        if (local.length > 0) {
          void idbPut(snapshotsKey(), local);
        }
      }
    });
    return () => {
      live = false;
    };
  }, []);

  const showNote = (message: string, warning = false) => {
    setNote(message);
    setNoteIsWarning(warning);
  };

  const take = async () => {
    mutatedRef.current = true;
    const snap: Snapshot = {
      id: `snap-${Date.now()}`,
      name: name.trim() || `Snapshot ${snaps.length + 1}`,
      at: new Date().toLocaleString(),
      project: JSON.parse(JSON.stringify(project)) as VideoProject,
    };
    const next = [snap, ...snaps];
    setName("");
    const persisted = await persistSnapshotsDurable(next);
    if (persisted) {
      setSnaps(next.map(({ sessionOnly: _omit, ...rest }) => rest));
      showNote(`Saved "${snap.name}".`);
    } else {
      setSnaps([{ ...snap, sessionOnly: true }, ...snaps]);
      showNote(
        `Not safely saved: browser storage is full, so "${snap.name}" is kept for this session only and will be lost if you close or reload this tab. Download project JSON to back up your work.`,
        true,
      );
    }
  };

  const removeSnap = async (id: string) => {
    mutatedRef.current = true;
    const next = snaps.filter((x) => x.id !== id);
    setSnaps(next);
    const persisted = await persistSnapshotsDurable(next);
    if (!persisted) {
      showNote(
        "Browser storage is full; this snapshot change is kept for this session only and is not safely saved.",
        true,
      );
    }
  };

  const download = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(project.name || "studio-project").replace(/\s+/g, "-").toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importFile = async (file: File) => {
    // Bound the untrusted file before reading it into memory (#619/#620).
    if (file.size > 64 * 1024 * 1024) {
      showNote("That project file is too large to import (64 MB limit).");
      return;
    }
    try {
      const parsed: unknown = JSON.parse(await file.text());
      // Issue #619: an imported file is untrusted. Validate the scene
      // and object schema and store only supported rich-text markup.
      const validated = validateImportedProject<VideoProject>(parsed);
      if (!validated) throw new Error("not a studio project");
      loadProject(validated);
      showNote(`Imported "${validated.name ?? "project"}".`);
    } catch {
      showNote("That file is not a studio project JSON.");
    }
  };

  return (
    <div className="panel">
      <div className="panel-title">Project & snapshots</div>
      <div className="lib-row">
        <input
          type="text"
          placeholder="Snapshot name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="button" onClick={() => void take()}>Take snapshot</button>
      </div>
      {snaps.map((s) => (
        <div key={s.id} className="lib-snap">
          <span>
            {s.name} <span className="muted">{s.at}</span>
            {s.sessionOnly && (
              <>
                {" "}
                <span className="storage-alert-tag">session only — not safely saved</span>
              </>
            )}
          </span>
          <span>
            <button
              type="button"
              onClick={() => {
                loadProject(JSON.parse(JSON.stringify(s.project)) as VideoProject);
                showNote(`Restored "${s.name}".`);
              }}
            >
              Restore
            </button>
            <button type="button" onClick={() => void removeSnap(s.id)}>
              Delete
            </button>
          </span>
        </div>
      ))}
      <div className="lib-row">
        <button type="button" onClick={download}>Download project JSON</button>
        <button type="button" onClick={() => fileRef.current?.click()}>Import JSON</button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importFile(f);
            e.target.value = "";
          }}
        />
      </div>
      {note && (
        <p className={noteIsWarning ? "storage-alert" : "muted"} role={noteIsWarning ? "alert" : undefined}>
          {note}
        </p>
      )}
    </div>
  );
}
