"use client";

import { useEffect, useMemo } from "react";
import { ImagePlus, X } from "lucide-react";
import { ACCEPTED_PHOTO_TYPES, MAX_PHOTOS } from "@/components/photo-upload";

export function PhotoPicker({ files, onChange, disabled, max = MAX_PHOTOS }: {
  files: File[]; onChange: (files: File[]) => void; disabled?: boolean; max?: number;
}) {
  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  return (
    <div className="photo-picker">
      {previews.map((url, index) => (
        <div className="photo-thumb" key={url}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={`Damage photo ${index + 1}`} />
          {!disabled && <button type="button" aria-label="Remove photo" onClick={() => onChange(files.filter((_, i) => i !== index))}><X size={12} /></button>}
        </div>
      ))}
      {files.length < max && !disabled && (
        <label className="photo-add">
          <ImagePlus size={18} /><span>Add photos</span>
          <input type="file" accept={ACCEPTED_PHOTO_TYPES.join(",") + ",image/*"} multiple hidden
            onChange={(event) => { onChange([...files, ...Array.from(event.target.files || [])].slice(0, max)); event.target.value = ""; }} />
        </label>
      )}
    </div>
  );
}
