"use client";

import { useState } from "react";

/** A button that opens the file picker and also accepts dropped images. */
export function UploadBox({ onUpload, large = false }: { onUpload: (files: File[]) => void; large?: boolean }) {
  const [over, setOver] = useState(false);
  return (
    <label className={`drop${over ? " over" : ""}${large ? " large" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onUpload([...e.dataTransfer.files]); }}>
      <strong><span aria-hidden>＋</span> Upload bills</strong><span>Choose or drop PNG or JPG images</span>
      <input type="file" accept="image/png,image/jpeg" multiple onChange={(e) => { onUpload([...(e.target.files ?? [])]); e.target.value = ""; }} />
    </label>
  );
}
