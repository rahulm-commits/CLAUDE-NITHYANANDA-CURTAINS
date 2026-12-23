import React, { useCallback, useEffect, useState } from 'react';
import { Check, Edit3, Plus, StickyNote } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { cacheRecords, enqueueOfflineMutation, getCachedRecords } from '../lib/offline-sync';

interface NoteRow {
  id: number;
  customerId: number;
  orderId: number | null;
  entryDate: string;
  noteText: string;
  authorName: string | null;
  authorDesignation: string | null;
  updatedAt: string;
}

interface StickyNotepadProps {
  customerId: number;
  orderId?: number | null;
}

export const StickyNotepad: React.FC<StickyNotepadProps> = ({ customerId, orderId }) => {
  const { getAuthHeaders, employee } = useAuth();
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [newDate, setNewDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newText, setNewText] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const cacheKey = `notes:${customerId}:${orderId ?? 'all'}`;

  const loadNotes = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      const qs = orderId ? `?orderId=${orderId}` : '';
      const res = await fetch(`/api/customers/${customerId}/notes${qs}`, { headers });
      const body = await res.json();
      if (res.ok) {
        setNotes(body.notes || []);
        await cacheRecords(cacheKey, body.notes || []);
      }
    } catch {
      const cached = await getCachedRecords<NoteRow[]>(cacheKey);
      if (cached?.data) setNotes(cached.data);
    }
  }, [cacheKey, customerId, getAuthHeaders, orderId]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newText.trim()) return;
    setSaving(true);
    setStatusMsg(null);

    if (!navigator.onLine) {
      await enqueueOfflineMutation({
        type: 'add_sticky_note',
        label: `Sticky note for customer #${customerId}`,
        endpoint: `/api/customers/${customerId}/notes`,
        method: 'POST',
        payload: { orderId: orderId ?? null, entryDate: newDate, noteText: newText.trim() },
      });
      setNotes((prev) => [
        {
          id: -Date.now(),
          customerId,
          orderId: orderId ?? null,
          entryDate: newDate,
          noteText: newText.trim(),
          authorName: `${employee?.name || 'You'} (Offline Draft)`,
          authorDesignation: employee?.designation || null,
          updatedAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      setNewText('');
      setStatusMsg('Saved offline. Will sync automatically when reconnected.');
      setSaving(false);
      return;
    }

    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/customers/${customerId}/notes`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ orderId: orderId ?? null, entryDate: newDate, noteText: newText }),
      });
      if (!res.ok) throw new Error('Failed to save note.');
      setNewText('');
      await loadNotes();
    } catch (err: unknown) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to save note.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (noteId: number) => {
    if (!editText.trim()) return;
    setSaving(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/notes/${noteId}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ noteText: editText }),
      });
      if (!res.ok) throw new Error('Failed to update note.');
      setEditingId(null);
      await loadNotes();
    } catch (err: unknown) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to update note.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-4 space-y-4">
      <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-2.5">
        <div className="flex items-center gap-2">
          <StickyNote className="h-4 w-4 text-[#065F46]" />
          <h4 className="font-display text-sm font-semibold text-[#1C1917]">
            Customer Sticky Notepad
          </h4>
        </div>
        <span className="font-mono text-xs text-[#57534E]">{notes.length} entries</span>
      </div>

      <form onSubmit={(e) => void handleAddNote(e)} className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            className="rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-1.5 font-mono text-xs text-[#1C1917]"
          />
          <span className="text-xs text-[#57534E]">
            Author: {employee?.name || 'Employee'}
          </span>
        </div>
        <textarea
          rows={2}
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          placeholder="Add site visit remarks, fabric preferences, or follow-up notes..."
          className="w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm text-[#1C1917]"
        />
        <div className="flex items-center justify-between gap-2">
          {statusMsg ? (
            <span className="text-xs text-[#065F46]">{statusMsg}</span>
          ) : (
            <span className="text-xs text-[#57534E]">Saved permanently per customer</span>
          )}
          <button
            type="submit"
            disabled={saving || !newText.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#047857] disabled:opacity-50 min-h-[36px]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Note</span>
          </button>
        </div>
      </form>

      {notes.length > 0 && (
        <div className="space-y-2.5 pt-1 max-h-64 overflow-y-auto">
          {notes.map((n) => (
            <div key={n.id} className="rounded-lg border border-[#E4DFD5] bg-white p-3 text-sm">
              <div className="flex items-center justify-between gap-2 text-xs text-[#57534E]">
                <span>
                  <span className="font-mono">{n.entryDate}</span> · {n.authorName || 'Employee'}
                </span>
                {n.id > 0 && editingId !== n.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(n.id);
                      setEditText(n.noteText);
                    }}
                    className="inline-flex items-center gap-1 text-[#065F46] hover:underline"
                  >
                    <Edit3 className="h-3 w-3" />
                    <span>Edit</span>
                  </button>
                )}
              </div>

              {editingId === n.id ? (
                <div className="mt-2 space-y-2">
                  <textarea
                    rows={2}
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5 text-sm"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-md border border-[#E4DFD5] px-2.5 py-1 text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveEdit(n.id)}
                      className="inline-flex items-center gap-1 rounded-md bg-[#065F46] px-2.5 py-1 text-xs text-white"
                    >
                      <Check className="h-3 w-3" />
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              ) : (
                <p className="mt-1.5 whitespace-pre-wrap text-[#1C1917]">{n.noteText}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
