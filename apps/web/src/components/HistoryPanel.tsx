import { useEffect, useState } from 'react';
import {
  errorMessage,
  fileSlug,
  type MapVersion,
  type MapVersionAction,
  type MapVersionSummary,
} from '@icinga-monitoring-map/shared';
import { api } from '../api/client';
import { relativeTime } from '../lib/format';

const ACTION_LABELS: Record<MapVersionAction, string> = {
  baseline: 'Baseline',
  create: 'Created',
  import: 'Imported',
  duplicate: 'Duplicated',
  save: 'Saved',
  restore: 'Restored',
};

interface Props {
  mapId: string;
  /** Changes whenever the map is saved, so the list reloads. */
  revision: string;
  previewVersion: number | null;
  onPreview: (v: MapVersion) => void;
  onRestore: (version: number) => void;
  onClose: () => void;
}

/** Version history (who changed what, when) with preview, download and restore. */
export function HistoryPanel({ mapId, revision, previewVersion, onPreview, onRestore, onClose }: Props) {
  const [versions, setVersions] = useState<MapVersionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listVersions(mapId)
      .then((v) => {
        if (!cancelled) {
          setVersions(v);
          setError(null);
        }
      })
      .catch((e: unknown) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [mapId, revision]);

  const withVersion = async (version: number, fn: (v: MapVersion) => void) => {
    setBusy(version);
    try {
      fn(await api.getVersion(mapId, version));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const download = (v: MapVersion) => {
    const blob = new Blob([JSON.stringify(v.snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileSlug(v.snapshot.name)}-v${v.version}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <aside className="property-panel history-panel" data-testid="history-panel">
      <div className="panel-title-row">
        <div className="panel-title">Version history</div>
        <button type="button" className="ghost" onClick={onClose} aria-label="Close history">
          ✕
        </button>
      </div>
      {error && <p className="error-text small">{error}</p>}
      {versions === null && !error && <p className="muted small">Loading…</p>}
      {versions?.length === 0 && <p className="muted small">No versions yet. Each save creates one.</p>}
      <ol className="version-list">
        {versions?.map((v, i) => (
          <li
            key={v.version}
            className={`version ${previewVersion === v.version ? 'previewing' : ''}`}
            data-testid="version"
            data-version={v.version}
          >
            <div className="version-head">
              <strong>v{v.version}</strong>
              <span className="pill">{ACTION_LABELS[v.action]}</span>
              {i === 0 && <span className="pill current">current</span>}
              <span className="spacer" />
              <span className="muted small" title={new Date(v.createdAt).toLocaleString()}>
                {relativeTime(v.createdAt)}
              </span>
            </div>
            <div className="muted small">
              {v.author ?? 'unknown user'} · {v.nodeCount} nodes, {v.edgeCount} connections
            </div>
            {v.summary.length > 0 && (
              <ul className="version-summary small">
                {v.summary.map((line, j) => (
                  <li key={j}>{line}</li>
                ))}
              </ul>
            )}
            <div className="version-actions">
              <button
                type="button"
                className="ghost"
                disabled={busy !== null}
                onClick={() => void withVersion(v.version, onPreview)}
                data-testid="version-preview"
              >
                Preview
              </button>
              <button
                type="button"
                className="ghost"
                disabled={busy !== null}
                onClick={() => void withVersion(v.version, download)}
              >
                Download
              </button>
              {i > 0 && (
                <button
                  type="button"
                  className="ghost"
                  disabled={busy !== null}
                  onClick={() => onRestore(v.version)}
                  data-testid="version-restore"
                >
                  Restore
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </aside>
  );
}
