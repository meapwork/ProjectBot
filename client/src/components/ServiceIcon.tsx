import { KNOWN_SERVICES, LATER } from '../../../shared/toolCatalog';
import { AppGlyph } from './AppGlyph';

/** The name of a service's picture in client/public/service-icons, from its name or its label. */
export const iconFile = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const PICTURES = new Set([
  ...KNOWN_SERVICES.map((s) => iconFile(s.name)),
  ...LATER.map((l) => iconFile(l.label)),
]);

/** Simple Icons (CC0-1.0). Cursor writes to bots and is not a service of the catalog. */
const CURSOR =
  'M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23';

/**
 * A service's own icon, in its own colours, from a file that comes with the app: nothing is loaded from the vendor.
 * What is no service of the catalog (the owner's own server, Craft Anything) gets a plain drawing.
 */
export function ServiceIcon({ name, size = 24 }: { name: string; size?: number }) {
  const file = iconFile(name);
  if (PICTURES.has(file))
    return (
      <img
        className="service-logo"
        src={`/service-icons/${file}.webp`}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
      />
    );
  if (file === 'cursor')
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={CURSOR} />
      </svg>
    );
  return <AppGlyph kind={file === 'craft-anything' ? 'flow' : 'globe'} size={size} />;
}
