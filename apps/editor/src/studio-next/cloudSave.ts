/**
 * cloudSave.ts: cloud save, studio hub listing, and named snapshots
 * for studio-next (issue #541).
 *
 * Persists studio-next projects to the same `studio_projects` store
 * Studio uses, and implements named snapshots as versioned copies in
 * the project record, preserving pre-restore state on restore.
 *
 * Admin switch: `filmcraft-cloud-save` (default: on). When off, cloud
 * save and hub sync are inert (local-only).
 */
import { isStudioNextFeatureEnabled, type StudioNextFlagOverrides } from "./featureFlags";
import type { PersistedFilmCraftProject } from "./ocfProjectMapping";

export interface ProjectSnapshot {
  id: string;
  name: string;
  createdAt: string;
  document: PersistedFilmCraftProject;
}

export interface StudioProjectRecord {
  id: string;
  title: string;
  ownerId: string;
  updatedAt: string;
  document: PersistedFilmCraftProject;
  snapshots: ProjectSnapshot[];
}

export interface CloudProjectStore {
  list(): Promise<StudioProjectRecord[]>;
  get(projectId: string): Promise<StudioProjectRecord | null>;
  save(record: StudioProjectRecord): Promise<StudioProjectRecord>;
}

export async function saveProjectToCloud(
  store: CloudProjectStore | null,
  record: StudioProjectRecord,
  flags?: StudioNextFlagOverrides,
): Promise<{ saved: boolean; record: StudioProjectRecord; reason?: string }> {
  if (!isStudioNextFeatureEnabled(flags, "filmcraft-cloud-save")) {
    return { saved: false, record, reason: "cloud-save-disabled" };
  }
  if (!store) {
    return { saved: false, record, reason: "store-unconfigured" };
  }
  const saved = await store.save({
    ...record,
    updatedAt: new Date().toISOString(),
  });
  return { saved: true, record: saved };
}

export async function listHubProjects(
  store: CloudProjectStore | null,
  flags?: StudioNextFlagOverrides,
): Promise<{ enabled: boolean; projects: StudioProjectRecord[] }> {
  if (!isStudioNextFeatureEnabled(flags, "filmcraft-cloud-save")) {
    return { enabled: false, projects: [] };
  }
  if (!store) {
    return { enabled: true, projects: [] };
  }
  const projects = await store.list();
  return { enabled: true, projects };
}

export function createNamedSnapshot(
  record: StudioProjectRecord,
  name: string,
  flags?: StudioNextFlagOverrides,
): StudioProjectRecord {
  if (!isStudioNextFeatureEnabled(flags, "filmcraft-cloud-save")) {
    return record;
  }
  const snapshot: ProjectSnapshot = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim() || "Snapshot",
    createdAt: new Date().toISOString(),
    document: structuredClone(record.document),
  };
  return {
    ...record,
    snapshots: [snapshot, ...record.snapshots],
  };
}

export function restoreNamedSnapshot(
  record: StudioProjectRecord,
  snapshotId: string,
  flags?: StudioNextFlagOverrides,
): StudioProjectRecord {
  if (!isStudioNextFeatureEnabled(flags, "filmcraft-cloud-save")) {
    return record;
  }
  const target = record.snapshots.find((s) => s.id === snapshotId);
  if (!target) {
    return record;
  }
  const preRestoreSnapshot: ProjectSnapshot = {
    id: `snap-prerestore-${Date.now()}`,
    name: `Before restoring "${target.name}"`,
    createdAt: new Date().toISOString(),
    document: structuredClone(record.document),
  };
  return {
    ...record,
    updatedAt: new Date().toISOString(),
    document: structuredClone(target.document),
    snapshots: [preRestoreSnapshot, ...record.snapshots],
  };
}
