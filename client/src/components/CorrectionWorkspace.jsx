import React, { useState } from 'react';
import { ArrowRight, ClipboardList, Download, MapPin, Upload } from 'lucide-react';
import { api } from '../api.js';

const field = 'bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-sky-500';
const button = 'inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-700 px-3 py-2 text-sm hover:bg-zinc-800 disabled:opacity-50';
const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-sky-500 px-3 py-2 text-sm font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-50';
const statuses = {
  pending: 'Pending',
  in_progress: 'In progress',
  submitted: 'Submitted',
  verified: 'Verified'
};

export default function CorrectionWorkspace({ business, listings, tasks, relocations, onChange }) {
  const [selection, setSelection] = useState([]);
  const [filter, setFilter] = useState('');
  const [move, setMove] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const selected = listings.filter(row => selection.includes(row.directory_id)).map(row => row.directory_id);
  const visible = listings.filter(row => row.directory_name.toLowerCase().includes(filter.trim().toLowerCase()));
  const run = async (action) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      await onChange();
      setMessage({ text });
    } catch (error) {
      setMessage({ text: error.message, error: true });
    } finally {
      setBusy(false);
    }
  };
  const importFile = (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    run(async () => {
      if (file.size > 256 * 1024) throw new Error('Choose a CSV under 256 KB.');
      const { imported } = await api.importCitations(business.id, await file.text());
      return `${imported} citation records imported.`;
    });
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60" aria-labelledby="corrections-title">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-5 py-4">
        <h2 id="corrections-title" className="flex items-center gap-2 font-medium">
          <ClipboardList className="h-4 w-4 text-sky-400" /> Citation corrections
        </h2>
        <div className="flex flex-wrap gap-2">
          <label className={button}>
            <Upload className="h-4 w-4" /> Import CSV
            <input type="file" accept=".csv,text/csv" className="sr-only" disabled={busy} onChange={importFile} />
          </label>
          <a href={api.citationExportUrl(business.id)} className={button}>
            <Download className="h-4 w-4" /> Export CSV
          </a>
        </div>
      </div>
      <div className="space-y-5 p-5">
        <fieldset disabled={busy}>
          <legend className="mb-2 text-sm font-medium">Select directories</legend>
          <div className="flex flex-wrap items-center gap-2">
            <input className={`${field} min-w-0 flex-1`} type="search" placeholder="Filter directories"
              aria-label="Filter directories" value={filter} onChange={event => setFilter(event.target.value)} />
            <button type="button" className={button} disabled={!visible.length}
              onClick={() => setSelection([...new Set([...selected, ...visible.map(row => row.directory_id)])])}>
              Select shown
            </button>
            <button type="button" className={button} disabled={!selected.length} onClick={() => setSelection([])}>Clear</button>
          </div>
          <div className="mt-2 grid max-h-44 gap-x-4 overflow-auto rounded-lg border border-zinc-800 bg-zinc-950/60 p-2 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map(row => (
              <label key={row.directory_id} className="flex items-center gap-2 rounded px-2 py-2 text-sm hover:bg-zinc-800">
                <input type="checkbox" className="accent-sky-500" checked={selected.includes(row.directory_id)}
                  onChange={event => setSelection(event.target.checked ? [...selected, row.directory_id]
                    : selected.filter(id => id !== row.directory_id))} />
                {row.directory_name}
              </label>
            ))}
            {!visible.length && <p className="px-2 py-2 text-sm text-zinc-400">No matching directories.</p>}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto text-sm text-zinc-400">{selected.length} selected</span>
          {business.address && (
            <button type="button" className={button} disabled={busy}
              onClick={() => setMove({ oldAddress: business.address, newAddress: '' })}>
              <MapPin className="h-4 w-4" /> Record relocation
            </button>
          )}
          <button type="button" className={primary} disabled={busy || !selected.length}
            onClick={() => run(async () => {
              const { created } = await api.createBulkTasks(business.id, selected);
              return created ? `${created} correction tasks created.` : 'Open correction tasks already exist for the selection.';
            })}>Create correction tasks</button>
        </div>
        {move && (
          <form className="space-y-3 rounded-lg border border-sky-500/30 bg-zinc-950/60 p-4"
            onSubmit={event => {
              event.preventDefault();
              run(async () => {
                const { created } = await api.relocate(business.id, {
                  old_address: move.oldAddress, new_address: move.newAddress, directory_ids: selected
                });
                setMove(null);
                return `Relocation recorded. ${created} address correction tasks created.`;
              });
            }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">Previous canonical address
                <textarea readOnly value={move.oldAddress} className={field} rows={2} />
              </label>
              <label className="grid gap-1 text-sm">New canonical address
                <textarea required value={move.newAddress} className={field} rows={2}
                  onChange={event => setMove({ ...move, newAddress: event.target.value })} />
              </label>
            </div>
            <p className="text-xs text-zinc-400">Saving updates the canonical address and creates tasks for the selected directories.</p>
            <div className="flex flex-wrap gap-2">
              <button className={primary} disabled={busy || !selected.length}>Save relocation</button>
              <button type="button" className={button} disabled={busy} onClick={() => setMove(null)}>Cancel</button>
            </div>
          </form>
        )}
        {message && <p role={message.error ? 'alert' : 'status'} className={`text-sm ${message.error ? 'text-rose-400' : 'text-emerald-400'}`}>{message.text}</p>}
        {tasks.length > 0 && (
          <div className="space-y-2 border-t border-zinc-800 pt-4">
            <h3 className="text-sm font-medium">Correction tasks</h3>
            {tasks.map(task => (
              <div key={task.id} className="flex flex-wrap items-start gap-3 rounded-lg bg-zinc-950/60 px-3 py-2">
                <div className="min-w-40 flex-1">
                  <p className="text-sm font-medium">{task.title}</p>
                  <p className="whitespace-pre-line text-xs text-zinc-400">{task.detail}</p>
                  {task.deep_link && <a href={task.deep_link} target="_blank" rel="noreferrer" className="text-xs text-sky-400">Open directory</a>}
                </div>
                <select className={field} aria-label={`Status for ${task.title}`} value={task.correction_status} disabled={busy}
                  onChange={event => {
                    const status = event.target.value;
                    run(async () => {
                      await api.setCorrectionStatus(task.id, status);
                      return 'Correction status saved.';
                    });
                  }}>
                  {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
            ))}
          </div>
        )}
        {relocations.length > 0 && (
          <details className="border-t border-zinc-800 pt-4 text-sm">
            <summary className="cursor-pointer font-medium">Relocation history ({relocations.length})</summary>
            <ul className="mt-3 space-y-2">
              {relocations.map(move => (
                <li key={move.id} className="flex flex-wrap items-center gap-2 text-zinc-300">
                  <time dateTime={new Date(move.created_at).toISOString()} className="text-zinc-400">
                    {new Date(move.created_at).toLocaleDateString()}
                  </time>
                  <span>{move.old_address}</span><ArrowRight className="h-4 w-4 text-sky-400" aria-label="to" />
                  <span>{move.new_address}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}
