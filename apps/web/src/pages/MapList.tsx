import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessage, STATE_LABELS, type MapSummary } from '@icinga-monitoring-map/shared';
import { api } from '../api/client';
import { useConfig } from '../hooks/useConfig';
import { relativeTime } from '../lib/format';
import { StateBadge } from '../components/StateBadge';

type Dialog = { kind: 'create' } | { kind: 'rename'; map: MapSummary } | { kind: 'delete'; map: MapSummary } | null;

/** Map list: create, import, rename, duplicate, export and delete maps. */
export function MapListPage() {
  const config = useConfig();
  const navigate = useNavigate();
  const [maps, setMaps] = useState<MapSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => {
    api
      .listMaps()
      .then((m) => {
        setMaps(m);
        setError(null);
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, Math.max(10, config.pollIntervalSec) * 1000);
    return () => clearInterval(t);
  }, [refresh, config.pollIntervalSec]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) setNotice(ok);
      setError(null);
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const onImport = async (file: File) => {
    let doc: unknown;
    try {
      doc = JSON.parse(await file.text());
    } catch {
      setError(`${file.name} is not valid JSON`);
      return;
    }
    await run(async () => {
      const m = await api.importMap(doc);
      setNotice(`Imported “${m.name}”`);
    });
  };

  return (
    <div className="list-page">
      <div className="list-header">
        <h1>Maps</h1>
        <span className="spacer" />
        {config.canEdit && (
          <>
            <button type="button" onClick={() => fileInput.current?.click()} data-testid="import">
              Import JSON…
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              hidden
              data-testid="import-file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void onImport(f);
              }}
            />
            <button
              type="button"
              className="primary"
              onClick={() => setDialog({ kind: 'create' })}
              data-testid="new-map"
            >
              New map
            </button>
          </>
        )}
      </div>
      {config.mode === 'mock' && (
        <div className="banner info">
          Mock mode: statuses are simulated (no Icinga connection configured). Set <code>ICINGA_URL</code> to connect to
          a real Icinga 2.
        </div>
      )}
      {error && (
        <div className="banner error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="banner ok" role="status" onAnimationEnd={() => setNotice(null)}>
          {notice}
        </div>
      )}

      {maps === null ? (
        <p className="muted">Loading…</p>
      ) : maps.length === 0 ? (
        <p className="muted">No maps yet. {config.canEdit && 'Create one or import a JSON file.'}</p>
      ) : (
        <table className="map-table" data-testid="map-table">
          <thead>
            <tr>
              <th aria-label="State" />
              <th>Name</th>
              <th>Nodes</th>
              <th>Last updated</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {maps.map((m) => (
              <tr key={m.id} data-testid="map-row">
                <td title={STATE_LABELS[m.worstState]}>
                  <StateBadge state={m.worstState} size={20} />
                </td>
                <td>
                  <Link to={`/maps/${m.id}`} className="map-link">
                    {m.name}
                  </Link>
                  {m.description && <div className="muted small">{m.description}</div>}
                </td>
                <td>{m.nodeCount}</td>
                <td title={new Date(m.updatedAt).toLocaleString()}>{relativeTime(m.updatedAt)}</td>
                <td className="row-actions">
                  <Link to={`/maps/${m.id}`} className="button ghost">
                    View
                  </Link>
                  {config.canEdit && (
                    <>
                      <Link to={`/maps/${m.id}/edit`} className="button ghost">
                        Edit
                      </Link>
                      <button type="button" className="ghost" onClick={() => setDialog({ kind: 'rename', map: m })}>
                        Rename
                      </button>
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => void run(() => api.duplicateMap(m.id), `Duplicated “${m.name}”`)}
                      >
                        Duplicate
                      </button>
                    </>
                  )}
                  <a className="button ghost" href={api.exportUrl(m.id)} download>
                    Export
                  </a>
                  {config.canEdit && (
                    <button
                      type="button"
                      className="ghost danger"
                      onClick={() => setDialog({ kind: 'delete', map: m })}
                    >
                      Delete
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {dialog?.kind === 'create' && (
        <NameDialog
          title="New map"
          submitLabel="Create and edit"
          onCancel={() => setDialog(null)}
          onSubmit={async (name, description) => {
            const m = await api.createMap(name, description);
            setDialog(null);
            navigate(`/maps/${m.id}/edit`);
          }}
        />
      )}
      {dialog?.kind === 'rename' && (
        <NameDialog
          title="Rename map"
          submitLabel="Rename"
          initialName={dialog.map.name}
          initialDescription={dialog.map.description ?? ''}
          onCancel={() => setDialog(null)}
          onSubmit={async (name, description) => {
            const full = await api.getMap(dialog.map.id);
            await api.saveMap({ ...full, name, description: description || undefined });
            setDialog(null);
            refresh();
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title="Delete map?"
          text={`“${dialog.map.name}” will be deleted permanently. Export it first if you may need it again.`}
          confirmLabel="Delete"
          onCancel={() => setDialog(null)}
          onConfirm={async () => {
            await api.deleteMap(dialog.map.id);
            setDialog(null);
            setNotice(`Deleted “${dialog.map.name}”`);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function Modal({ title, children, onCancel }: { title: string; children: React.ReactNode; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="modal" onCancel={onCancel} aria-label={title}>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

function NameDialog(props: {
  title: string;
  submitLabel: string;
  initialName?: string;
  initialDescription?: string;
  onCancel: () => void;
  onSubmit: (name: string, description: string) => Promise<void>;
}) {
  const [name, setName] = useState(props.initialName ?? '');
  const [description, setDescription] = useState(props.initialDescription ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await props.onSubmit(name.trim(), description.trim());
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <Modal title={props.title} onCancel={props.onCancel}>
      <form onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required data-testid="dialog-name" />
        </label>
        <label className="field">
          <span>Description (optional)</span>
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        {error && <p className="error-text">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={props.onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || !name.trim()} data-testid="dialog-submit">
            {props.submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ConfirmDialog(props: {
  title: string;
  text: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={props.title} onCancel={props.onCancel}>
      <p>{props.text}</p>
      {error && <p className="error-text">{error}</p>}
      <div className="modal-actions">
        <button type="button" onClick={props.onCancel} autoFocus>
          Cancel
        </button>
        <button
          type="button"
          className="danger solid"
          disabled={busy}
          data-testid="confirm"
          onClick={() => {
            setBusy(true);
            props.onConfirm().catch((e: unknown) => {
              setError(errorMessage(e));
              setBusy(false);
            });
          }}
        >
          {props.confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
