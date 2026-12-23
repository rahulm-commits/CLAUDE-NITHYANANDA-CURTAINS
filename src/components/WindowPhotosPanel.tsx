import React, { useCallback, useEffect, useState } from 'react';
import { Camera, Maximize2, Trash2, Upload, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { compressImageFile } from '../lib/image-upload';
import { MAX_WINDOW_PHOTOS } from '../shared/curtain-config';

export interface WindowPhotoRow {
  id: number;
  windowId: number;
  photoUrl: string;
  thumbnailUrl: string | null;
  caption: string | null;
  sortOrder: number;
}

interface WindowPhotosPanelProps {
  windowId: number;
  canEdit: boolean;
  onSummaryChange: (summary: { photoCount: number; firstPhotoThumbUrl: string | null }) => void;
  onOpenLightbox: (src: string, title: string) => void;
}

export const WindowPhotosPanel: React.FC<WindowPhotosPanelProps> = ({
  windowId,
  canEdit,
  onSummaryChange,
  onOpenLightbox,
}) => {
  const { getAuthHeaders } = useAuth();
  const [photos, setPhotos] = useState<WindowPhotoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [captionDraft, setCaptionDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPhotos = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/windows/${windowId}/photos`, { headers });
      const body = await res.json();
      if (res.ok) {
        const list: WindowPhotoRow[] = body.photos || [];
        setPhotos(list);
        onSummaryChange({
          photoCount: list.length,
          firstPhotoThumbUrl: list[0] ? list[0].thumbnailUrl || list[0].photoUrl : null,
        });
      }
    } catch {
      setError('Could not load window photos.');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders, windowId, onSummaryChange]);

  useEffect(() => {
    void loadPhotos();
  }, [loadPhotos]);

  const handleUploadFile = async (file: File | undefined) => {
    if (!file || !canEdit) return;
    if (photos.length >= MAX_WINDOW_PHOTOS) {
      setError(`Maximum ${MAX_WINDOW_PHOTOS} photos allowed per window.`);
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const [photoUrl, thumbnailUrl] = await Promise.all([
        compressImageFile(file, 1024, 0.8),
        compressImageFile(file, 220, 0.68),
      ]);
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/windows/${windowId}/photos`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          photoUrl,
          thumbnailUrl,
          caption: captionDraft.trim() || null,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error || 'Could not save photo.');
        return;
      }
      setCaptionDraft('');
      await loadPhotos();
    } catch {
      setError('Unable to read or upload photo.');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (photoId: number) => {
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/window-photos/${photoId}`, {
        method: 'DELETE',
        headers,
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error || 'Could not remove photo.');
        return;
      }
      setConfirmDeleteId(null);
      await loadPhotos();
    } catch {
      setError('Could not remove photo.');
    }
  };

  return (
    <div className="rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-[#1C1917]">
            Window photos ({photos.length}/{MAX_WINDOW_PHOTOS})
          </h4>
          <p className="text-xs text-[#57534E]">
            Photos belong only to this window (kept separate from cloth photos).
          </p>
        </div>
        {canEdit && photos.length < MAX_WINDOW_PHOTOS && (
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#065F46] px-3 py-2 text-xs font-semibold text-white hover:bg-[#047857] min-h-[38px]">
              <Camera className="h-3.5 w-3.5" />
              <span>{uploading ? 'Saving...' : 'Take photo'}</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={uploading}
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  void handleUploadFile(f);
                  e.target.value = '';
                }}
              />
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[38px]">
              <Upload className="h-3.5 w-3.5 text-[#065F46]" />
              <span>Upload</span>
              <input
                type="file"
                accept="image/*"
                disabled={uploading}
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  void handleUploadFile(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        )}
      </div>

      {canEdit && photos.length < MAX_WINDOW_PHOTOS && (
        <input
          type="text"
          value={captionDraft}
          onChange={(e) => setCaptionDraft(e.target.value)}
          placeholder="Optional caption for the next photo (e.g. Left side AC pipe)"
          className="w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs"
        />
      )}

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-900">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-xs text-[#57534E]">Loading window photos...</p>
      ) : photos.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[#E4DFD5] bg-white p-4 text-center text-xs text-[#57534E]">
          No window photos added yet.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo) => (
            <div
              key={photo.id}
              className="overflow-hidden rounded-lg border border-[#E4DFD5] bg-white flex flex-col"
            >
              <button
                type="button"
                onClick={() =>
                  onOpenLightbox(photo.photoUrl, photo.caption || 'Window photo')
                }
                className="relative group block w-full"
              >
                <img
                  src={photo.thumbnailUrl || photo.photoUrl}
                  alt={photo.caption || 'Window photo'}
                  className="h-28 w-full object-cover"
                />
                <span className="absolute right-1.5 top-1.5 rounded bg-black/60 p-1 text-white">
                  <Maximize2 className="h-3 w-3" />
                </span>
              </button>
              <div className="p-2 text-[11px] flex-1 flex flex-col justify-between gap-2">
                <p className="text-[#1C1917] break-words">
                  {photo.caption || <span className="text-[#A8A29E]">No caption</span>}
                </p>
                {canEdit &&
                  (confirmDeleteId === photo.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleDelete(photo.id)}
                        className="flex-1 rounded bg-red-600 px-2 py-1 text-[10px] font-semibold text-white"
                      >
                        Confirm remove
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded border border-[#E4DFD5] p-1 text-[#57534E]"
                        aria-label="Cancel remove"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(photo.id)}
                      className="inline-flex items-center gap-1 self-start text-[11px] text-red-700 hover:underline"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Remove</span>
                    </button>
                  ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
