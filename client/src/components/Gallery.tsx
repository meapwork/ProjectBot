import { useState } from 'react';
import { Lightbox } from './Lightbox';

export interface GalleryPicture {
  src: string;
  name: string;
  width: number;
  height: number;
}
/** The most of a picture before it is opened, in pixels. */
const HIGH = 240;

/** Pictures in a conversation. Each opens as large as the window allows. */
export function Gallery({ pictures }: { pictures: GalleryPicture[] }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!pictures.length) return null;
  const shown = open === null ? null : pictures[open];
  const step = (by: number) => {
    const to = (open ?? 0) + by;
    return pictures[to] ? () => setOpen(to) : undefined;
  };
  return (
    <div className="gallery">
      {pictures.map((p, i) => (
        <button key={p.src} type="button" aria-label={`Open ${p.name}`} onClick={() => setOpen(i)}>
          {/* Its place is kept from the start, so what follows does not move when it comes in. */}
          <img
            src={p.src}
            alt=""
            loading="lazy"
            style={{
              aspectRatio: `${p.width} / ${p.height}`,
              width: Math.min(p.width, (HIGH * p.width) / p.height),
            }}
          />
        </button>
      ))}
      <Lightbox
        src={shown?.src ?? null}
        alt={shown?.name ?? ''}
        onClose={() => setOpen(null)}
        onPrevious={step(-1)}
        onNext={step(1)}
        caption={
          shown && pictures.length > 1
            ? `${open! + 1} of ${pictures.length} · ${shown.name}`
            : shown?.name
        }
      />
    </div>
  );
}
