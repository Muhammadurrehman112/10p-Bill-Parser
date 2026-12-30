"use client";

import { useState, type PointerEvent } from "react";

const LEVELS = [1, 1.5, 2, 3];
const LENS_SIZE = 240;
const LENS_ZOOM = 2.5;

interface Lens { left: number; top: number; size: string; position: string }

export function BillImage({ id, name }: { id: string; name: string }) {
  const [level, setLevel] = useState(0);
  const [magnify, setMagnify] = useState(true);
  const [lens, setLens] = useState<Lens | null>(null);
  const src = `/api/cases/${id}/image`;

  function follow(e: PointerEvent<HTMLImageElement>) {
    // On a touch screen, a finger would cover the lens and dragging has to scroll.
    if (!magnify || e.pointerType !== "mouse" || !e.currentTarget.naturalWidth) return setLens(null);
    const box = e.currentTarget.getBoundingClientRect();
    const half = LENS_SIZE / 2;
    setLens({
      left: e.clientX - half, top: e.clientY - half,
      size: `${box.width * LENS_ZOOM}px ${box.height * LENS_ZOOM}px`,
      position: `${half - (e.clientX - box.left) * LENS_ZOOM}px ${half - (e.clientY - box.top) * LENS_ZOOM}px`,
    });
  }

  return (
    <section className="panel image" aria-label="Bill image">
      <div className="toolbar"><span className="file">{name}</span>
        <div className="row">
          <button className="toggle" aria-pressed={magnify} title="Enlarge the part of the bill under the mouse" onClick={() => setMagnify(!magnify)}>Magnifier</button>
          <button aria-label="Zoom out" disabled={level === 0} onClick={() => setLevel(level - 1)}>−</button>
          <span>{LEVELS[level]! * 100}%</span>
          <button aria-label="Zoom in" disabled={level === LEVELS.length - 1} onClick={() => setLevel(level + 1)}>+</button>
        </div></div>
      <div className="image-scroll" onScroll={() => setLens(null)}>
        {/* A plain img keeps the uploaded file local and unmodified. */}
        <img src={src} alt={`Uploaded bill ${name}`} className={magnify ? "magnify" : undefined} style={{ width: `${LEVELS[level]! * 100}%` }}
          onPointerMove={follow} onPointerLeave={() => setLens(null)} />
      </div>
      {lens && <div className="lens" aria-hidden="true" style={{
        width: LENS_SIZE, height: LENS_SIZE, left: lens.left, top: lens.top,
        backgroundImage: `url("${src}")`, backgroundSize: lens.size, backgroundPosition: lens.position,
      }} />}
    </section>
  );
}
