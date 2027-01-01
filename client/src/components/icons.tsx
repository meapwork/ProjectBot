import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Base({ size = 14, children, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function CpuIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="4" y="4" width="8" height="8" rx="2" />
      <circle cx="8" cy="8" r="2" />
      <path d="M5 1.8v2.2M8 1.8v2.2M11 1.8v2.2M5 12v2.2M8 12v2.2M11 12v2.2M1.8 5h2.2M1.8 8h2.2M1.8 11h2.2M12 5h2.2M12 8h2.2M12 11h2.2" />
    </Base>
  );
}

export function MemoryIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="1.8" y="4.8" width="12.4" height="6.2" rx="2.6" />
      <path d="M4.4 9.2h7.2M5 7.6h1.4M7.3 7.6h1.4M9.6 7.6h1.4M4.2 11v2M8 11v2M11.8 11v2" />
    </Base>
  );
}

export function DriveIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m2.6 9.4 1.5-4.9a1 1 0 0 1 1-.7h5.8a1 1 0 0 1 1 .7l1.5 4.9v2.6a1 1 0 0 1-1 1H3.6a1 1 0 0 1-1-1zM2.6 9.4h10.8" />
      <circle cx="5" cy="11.2" r=".8" fill="currentColor" stroke="none" />
    </Base>
  );
}

export function PinIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M5.5 2h5M6.5 2v4.5L4 9.5h8L9.5 6.5V2M8 9.5V14" />
    </Base>
  );
}

export function ReplyIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m6 3-4.5 4L6 11V8.5c4 0 6.5.5 8.5 4.5 0-5.5-2.5-8-8.5-8z" />
    </Base>
  );
}

export function SmileIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="8" cy="8" r="6.5" />
      <path d="M5.5 6h.1m4.8 0h.1M5 9a3.25 3.25 0 0 0 6 0" />
    </Base>
  );
}

export function SpeakerIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M2 6h2.5L8 2.5v11L4.5 10H2zM10.5 6a3 3 0 0 1 0 4M12.5 3.5a6.5 6.5 0 0 1 0 9" />
    </Base>
  );
}

/** Portfolio / overview grid. */
export function GridIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="2" y="2" width="5" height="5" rx="1.5" />
      <rect x="9" y="2" width="5" height="5" rx="1.5" />
      <rect x="2" y="9" width="5" height="5" rx="1.5" />
      <rect x="9" y="9" width="5" height="5" rx="1.5" />
    </Base>
  );
}

/** Kanban columns. */
export function BoardIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="2" y="5" width="3.2" height="9" rx="1" />
      <rect x="6.4" y="2" width="3.2" height="12" rx="1" />
      <rect x="10.8" y="7.5" width="3.2" height="6.5" rx="1" />
    </Base>
  );
}

/** Terminal prompt: AI agent sessions and runs. */
export function TerminalIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="1.8" y="3" width="12.4" height="10" rx="2" />
      <path d="m4.4 6.2 2.4 1.8-2.4 1.8M8.4 10.8h2.4" />
    </Base>
  );
}

// ---- Provider brand marks -----------------------------------------------------------------------
// Marks inlined (the app works offline, so no CDN) for nominative identification only —
// trademarks belong to their owners. Claude Code and OpenCode come from Simple Icons (CC0);
// Codex (the OpenAI mark), Grok and Antigravity from LobeHub's AI brand icon set (lobehub/lobe-icons, MIT), as
// Simple Icons has none for them. Each is drawn in its brand colour (tokens --brand-*), or in the
// text colour where the brand colour is black/white, so it stays visible in both themes.

function BrandBase({ size = 14, color, children }: IconProps & { color: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      style={{ color }}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** Claude Code's mark (Simple Icons `claudecode`, CC0), in Claude orange. */
export function ClaudeIcon(props: IconProps) {
  return (
    <BrandBase {...props} color="var(--brand-claude)">
      <path d="M21 10.5h3v3h-3v3h-1.5v3H18v-3h-1.5v3H15v-3H9v3H7.5v-3H6v3H4.5v-3H3v-3H0v-3h3v-6h18Zm-15 0h1.5v-3H6Zm10.5 0H18v-3h-1.5z" />
    </BrandBase>
  );
}

/** OpenCode's mark (Simple Icons `opencode`, CC0). Its brand colour is black, so it follows
    the text colour and stays visible in dark mode. */
export function OpenCodeIcon(props: IconProps) {
  return (
    <BrandBase {...props} color="var(--text)">
      <path d="M22 24H2V0h20zM17 4.8H7v14.4h10z" />
    </BrandBase>
  );
}

/** Codex is OpenAI's: the OpenAI mark, as on the ChatGPT app (LobeHub `openai`, MIT). Black/white
    brand, so it follows the text colour. */
export function CodexIcon(props: IconProps) {
  return (
    <BrandBase {...props} color="var(--text)">
      <path
        fillRule="evenodd"
        d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"
      />
    </BrandBase>
  );
}

/** Grok's mark (LobeHub `grok`, MIT). Black/white brand, so it follows the text colour. */
export function GrokIcon(props: IconProps) {
  return (
    <BrandBase {...props} color="var(--text)">
      <path d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815" />
    </BrandBase>
  );
}

/** Antigravity's mark (LobeHub `antigravity`, MIT), in Antigravity blue. */
export function AntigravityIcon(props: IconProps) {
  return (
    <BrandBase {...props} color="var(--brand-antigravity)">
      <path d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z" />
    </BrandBase>
  );
}

/** Muse's mark (LobeHub `muse`, MIT), in Meta Muse blue. */
export function MuseIcon(props: IconProps) {
  return (
    <BrandBase {...props} color="var(--brand-muse)">
      <path d="M5.91 3.869C6.777 3.869 7.396 4.546 7.396 5.607 7.396 6.669 7.225 7.626 6.941 9.659 6.738 11.084 6.389 13.258 6.243 14.162 6.523 13.628 7.178 12.378 7.294 12.144 8.666 9.375 10.096 6.901 10.508 6.246 11.054 5.372 11.535 5.021 12.278 5.021 12.664 5.022 13.124 5.217 13.352 5.477 13.66 5.829 13.725 6.398 13.714 7.019 13.698 7.97 13.574 9.486 13.405 11.177 13.33 11.929 13.185 13.466 13.087 14.496 13.965 12.925 15.591 10.035 16.246 9.025 16.817 8.146 17.392 7.579 18.164 7.579 18.83 7.579 19.651 8.05 19.603 9.302 19.531 11.149 19.264 15.174 19.143 16.979 19.96 15.79 21.033 14.029 21.436 13.367 21.842 12.698 22.26 12.157 22.894 12.139 23.544 12.12 23.979 12.562 23.999 13.244 24.019 13.927 23.612 14.694 23.072 15.565 22.486 16.511 21.831 17.523 21.033 18.468 20.236 19.413 19.502 20.131 18.384 20.131 17.382 20.131 16.677 19.465 16.628 18.246 16.602 17.607 16.723 16.234 16.814 15.16 16.92 13.917 17.048 12.717 17.137 11.923 16.256 13.535 14.402 16.912 13.568 18.23 12.752 19.52 12.355 19.974 11.493 19.975 10.631 19.975 10.253 19.354 10.241 18.42 10.227 17.407 10.988 11.324 11.246 9.297 10.828 10.191 9.801 12.385 9.157 13.69 8.534 14.953 7.489 17.135 6.73 18.393 6.184 19.298 5.57 19.975 4.66 19.975 3.75 19.975 3.236 19.363 3.236 18.379 3.236 17.395 3.521 15.756 3.827 13.723 3.98 12.739 4.155 11.667 4.352 10.53 4.496 9.708 4.746 8.26 4.9 7.371 4.2 8.461 2.941 10.423 2.558 11.014 2.131 11.671 1.749 12.15 1.115 12.15 0.416 12.15 0 11.605 0 10.971 0 10.337 0.322 9.848 0.846 8.988 1.518 7.883 2.726 6.377 3.388 5.586 4.168 4.654 4.947 3.869 5.91 3.869Z" />
    </BrandBase>
  );
}

/** GitHub Copilot's mark (LobeHub `githubcopilot`, MIT). Follows text colour. */
export function CopilotIcon(props: IconProps) {
  return (
    <BrandBase {...props} color="var(--text)">
      <path
        fillRule="evenodd"
        d="M19.245 5.364c1.322 1.36 1.877 3.216 2.11 5.817.622 0 1.2.135 1.592.654l.73.964c.21.278.323.61.323.955v2.62c0 .339-.173.669-.453.868C20.239 19.602 16.157 21.5 12 21.5c-4.6 0-9.205-2.583-11.547-4.258-.28-.2-.452-.53-.453-.868v-2.62c0-.345.113-.679.321-.956l.73-.963c.392-.517.974-.654 1.593-.654l.029-.297c.25-2.446.81-4.213 2.082-5.52 2.461-2.54 5.71-2.851 7.146-2.864h.198c1.436.013 4.685.323 7.146 2.864zm-7.244 4.328c-.284 0-.613.016-.962.05-.123.447-.305.85-.57 1.108-1.05 1.023-2.316 1.18-2.994 1.18-.638 0-1.306-.13-1.851-.464-.516.165-1.012.403-1.044.996a65.882 65.882 0 00-.063 2.884l-.002.48c-.002.563-.005 1.126-.013 1.69.002.326.204.63.51.765 2.482 1.102 4.83 1.657 6.99 1.657 2.156 0 4.504-.555 6.985-1.657a.854.854 0 00.51-.766c.03-1.682.006-3.372-.076-5.053-.031-.596-.528-.83-1.046-.996-.546.333-1.212.464-1.85.464-.677 0-1.942-.157-2.993-1.18-.266-.258-.447-.661-.57-1.108-.32-.032-.64-.049-.96-.05zm-2.525 4.013c.539 0 .976.426.976.95v1.753c0 .525-.437.95-.976.95a.964.964 0 01-.976-.95v-1.752c0-.525.437-.951.976-.951zm5 0c.539 0 .976.426.976.95v1.753c0 .525-.437.95-.976.95a.964.964 0 01-.976-.95v-1.752c0-.525.437-.951.976-.951zM7.635 5.087c-1.05.102-1.935.438-2.385.906-.975 1.037-.765 3.668-.21 4.224.405.394 1.17.657 1.995.657h.09c.649-.013 1.785-.176 2.73-1.11.435-.41.705-1.433.675-2.47-.03-.834-.27-1.52-.63-1.813-.39-.336-1.275-.482-2.265-.394zm6.465.394c-.36.292-.6.98-.63 1.813-.03 1.037.24 2.06.675 2.47.968.957 2.136 1.104 2.776 1.11h.044c.825 0 1.59-.263 1.995-.657.555-.556.765-3.187-.21-4.224-.45-.468-1.335-.804-2.385-.906-.99-.088-1.875.058-2.265.394zM12 7.615c-.24 0-.525.015-.84.044.03.16.045.336.06.526l-.001.159a2.94 2.94 0 01-.014.25c.225-.022.425-.027.612-.028h.366c.187 0 .387.006.612.028-.015-.146-.015-.277-.015-.409.015-.19.03-.365.06-.526a9.29 9.29 0 00-.84-.044z"
      />
    </BrandBase>
  );
}

/** Cline's mark (LobeHub `cline`, MIT). Follows text colour. */
export function ClineIcon(props: IconProps) {
  return (
    <BrandBase {...props} color="var(--text)">
      <path
        fillRule="evenodd"
        d="M17.035 3.991c2.75 0 4.98 2.24 4.98 5.003v1.667l1.45 2.896a1.01 1.01 0 01-.002.909l-1.448 2.864v1.668c0 2.762-2.23 5.002-4.98 5.002H7.074c-2.751 0-4.98-2.24-4.98-5.002V17.33l-1.48-2.855a1.01 1.01 0 01-.003-.927l1.482-2.887V8.994c0-2.763 2.23-5.003 4.98-5.003h9.962zM8.265 9.6a2.274 2.274 0 00-2.274 2.274v4.042a2.274 2.274 0 004.547 0v-4.042A2.274 2.274 0 008.265 9.6zm7.326 0a2.274 2.274 0 00-2.274 2.274v4.042a2.274 2.274 0 104.548 0v-4.042A2.274 2.274 0 0015.59 9.6z"
      />
      <path d="M12.054 5.558a2.779 2.779 0 100-5.558 2.779 2.779 0 000 5.558z" />
    </BrandBase>
  );
}

/** Devin's mark (LobeHub `devin-color`, MIT), in Cognition's blues and teal tokens. */
export function DevinIcon(props: IconProps) {
  return (
    <BrandBase {...props} color="none">
      <path
        fill="var(--brand-devin-1)"
        d="M2.033 9.867l2.554 1.483a.589.589 0 00.592 0l2.554-1.483.01-.008a.608.608 0 00.11-.084l.013-.015a.631.631 0 00.076-.1c.003-.005.008-.01.01-.016a.558.558 0 00.052-.125l.007-.028a.611.611 0 00.019-.14V7.868c0-.572.307-1.105.8-1.392a1.595 1.595 0 011.598 0l1.277.742a.54.54 0 00.129.053l.028.01c.044.01.088.015.133.016h.006l.013-.002a.587.587 0 00.27-.074l.011-.004 2.554-1.483a.596.596 0 00.297-.516V2.253a.595.595 0 00-.297-.516L12.293.257a.587.587 0 00-.591 0L9.148 1.737l-.01.01a.609.609 0 00-.109.083l-.014.015a.632.632 0 00-.076.1c-.003.005-.008.01-.01.016a.57.57 0 00-.052.124l-.007.028a.612.612 0 00-.018.14v1.483c0 .572-.307 1.105-.8 1.393a1.597 1.597 0 01-1.599 0l-1.276-.742a.603.603 0 00-.13-.053l-.028-.008a.658.658 0 00-.133-.018h-.02a.57.57 0 00-.269.074c-.003.002-.008.002-.012.005L2.033 5.872a.596.596 0 00-.297.515v2.966c0 .213.113.41.297.515z"
      />
      <path
        fill="var(--brand-devin-2)"
        d="M15.943 10.607a1.596 1.596 0 011.599 0l1.276.74c.041.025.085.04.13.055l.028.008c.043.01.088.016.133.018h.005c.005 0 .01-.002.014-.003a.474.474 0 00.122-.016l.021-.005a.616.616 0 00.126-.052c.004-.002.009-.002.013-.005l2.554-1.482a.597.597 0 00.297-.516V6.383a.596.596 0 00-.297-.515l-2.552-1.483a.587.587 0 00-.592 0l-2.553 1.482-.011.008a.61.61 0 00-.108.084l-.014.016a.637.637 0 00-.076.1c-.003.005-.008.01-.01.016a.57.57 0 00-.052.124l-.007.029a.612.612 0 00-.018.14v1.482c0 .572-.307 1.105-.8 1.393a1.597 1.597 0 01-1.599 0l-1.276-.742a.584.584 0 00-.13-.053l-.028-.008a.62.62 0 00-.133-.018h-.02a.587.587 0 00-.269.074l-.012.004L9.15 10a.596.596 0 00-.296.516v2.966c0 .212.112.409.296.515l2.554 1.483s.008.002.012.005c.04.022.082.04.126.052l.02.004a.57.57 0 00.123.017l.014.002h.006c.054 0 .108-.01.16-.025a.587.587 0 00.13-.054l1.277-.741a1.597 1.597 0 012.398 1.392v1.482c0 .049.007.095.019.14l.007.028a.619.619 0 00.051.125c.004.006.008.01.01.016a.6.6 0 00.076.1l.014.015c.033.032.069.06.108.084.004.002.006.006.011.008l2.554 1.483a.59.59 0 00.593 0l2.554-1.483a.597.597 0 00.296-.516v-2.965a.595.595 0 00-.296-.516l-2.554-1.483s-.008-.002-.012-.005a.54.54 0 00-.126-.051c-.007-.003-.013-.003-.02-.005a.635.635 0 00-.125-.017h-.018a.557.557 0 00-.16.026.588.588 0 00-.13.053l-1.276.742a1.595 1.595 0 01-1.598 0 1.615 1.615 0 010-2.785l-.005-.001z"
      />
      <path
        fill="var(--brand-devin-3)"
        d="M14.848 18.265l-2.554-1.482-.012-.005a.526.526 0 00-.126-.052c-.007-.002-.014-.002-.02-.005a.64.64 0 00-.124-.017h-.02a.56.56 0 00-.16.026.588.588 0 00-.13.053l-1.276.742a1.594 1.594 0 01-1.598 0c-.493-.286-.8-.82-.8-1.393V14.65a.563.563 0 00-.018-.14l-.008-.028a.604.604 0 00-.051-.124l-.01-.017a.603.603 0 00-.076-.1l-.014-.015a.596.596 0 00-.109-.084c-.003-.002-.005-.006-.01-.008L5.178 12.65a.587.587 0 00-.591 0l-2.554 1.483a.596.596 0 00-.297.516v2.965c0 .213.113.41.297.516l2.554 1.483.012.004a.618.618 0 00.267.074l.016.002h.007a.55.55 0 00.16-.026.584.584 0 00.129-.053l1.277-.742a1.597 1.597 0 012.398 1.393v1.482c0 .05.007.095.019.14l.007.028c.013.044.03.085.051.125l.01.016c.022.036.047.07.076.1l.014.015c.032.032.069.06.109.084l.01.008 2.554 1.483a.587.587 0 00.593 0l2.554-1.483a.596.596 0 00.296-.515v-2.966a.596.596 0 00-.296-.516h-.002z"
      />
    </BrandBase>
  );
}

/** Mistral's mark (LobeHub `mistral-color`, MIT), in Mistral stripe tokens. */
export function MistralIcon(props: IconProps) {
  return (
    <BrandBase {...props} color="none">
      <path
        fill="var(--brand-mistral-1)"
        d="M3.428 3.4h3.429v3.428H3.428V3.4zm13.714 0h3.43v3.428h-3.43V3.4z"
      />
      <path
        fill="var(--brand-mistral-2)"
        d="M3.428 6.828h6.857v3.429H3.429V6.828zm10.286 0h6.857v3.429h-6.857V6.828z"
      />
      <path fill="var(--brand-mistral-3)" d="M3.428 10.258h17.144v3.428H3.428v-3.428z" />
      <path
        fill="var(--brand-mistral-4)"
        d="M3.428 13.686h3.429v3.428H3.428v-3.428zm6.858 0h3.429v3.428h-3.429v-3.428zm6.856 0h3.43v3.428h-3.43v-3.428z"
      />
      <path
        fill="var(--brand-mistral-5)"
        d="M0 17.114h10.286v3.429H0v-3.429zm13.714 0H24v3.429H13.714v-3.429z"
      />
    </BrandBase>
  );
}

/** Display names, so rows can name the CLI next to a generic glyph. */
export const PROVIDER_LABELS: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  grok: 'Grok',
  antigravity: 'Antigravity',
  opencode: 'OpenCode',
  muse: 'Muse',
  copilot: 'GitHub Copilot',
  cline: 'Cline',
  devin: 'Devin',
  mistral: 'Mistral Vibe',
  shell: 'Shell',
  custom: 'Custom command',
};

/** Official mark where verified, generic terminal glyph otherwise (never a wrong mark). */
export function ProviderIcon({ id, ...props }: IconProps & { id: string }) {
  if (id === 'claude') return <ClaudeIcon {...props} />;
  if (id === 'opencode') return <OpenCodeIcon {...props} />;
  if (id === 'codex') return <CodexIcon {...props} />;
  if (id === 'grok') return <GrokIcon {...props} />;
  if (id === 'antigravity') return <AntigravityIcon {...props} />;
  if (id === 'muse') return <MuseIcon {...props} />;
  if (id === 'copilot') return <CopilotIcon {...props} />;
  if (id === 'cline') return <ClineIcon {...props} />;
  if (id === 'devin') return <DevinIcon {...props} />;
  if (id === 'mistral') return <MistralIcon {...props} />;
  return <TerminalIcon {...props} />;
}

/** Rows: the board's List view. */
export function ListIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="3" cy="4.5" r=".9" fill="currentColor" stroke="none" />
      <circle cx="3" cy="8" r=".9" fill="currentColor" stroke="none" />
      <circle cx="3" cy="11.5" r=".9" fill="currentColor" stroke="none" />
      <path d="M6 4.5h7.5M6 8h7.5M6 11.5h7.5" />
    </Base>
  );
}

/** Page with a folded corner: one card in the List view (Notion's page glyph). */
export function PageIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4.4 2h4.4l3 3v8.6a1 1 0 0 1-1 1H4.4z" />
      <path d="m8.8 2v3h3M6.2 8.2h3.8M6.2 10.8h3.8" />
    </Base>
  );
}

/** A thin cross, drawn rather than typed: the close mark on tabs (Chrome's, not a multiplication sign). */
export function CloseIcon(props: IconProps) {
  return (
    <Base strokeWidth={1.6} {...props}>
      <path d="m4.2 4.8 7.6 6.4M11.8 4.8 4.2 11.2" />
    </Base>
  );
}

/** Stacked folders: the tracked-project list (mobile tab bar). */
export function FoldersIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M3.4 2.4v3.4M3.4 2.4h2.4l1.5 1.4h5.4a1 1 0 0 1 1 1v.8" />
      <rect x="2" y="6.6" width="12" height="7" rx="1.4" />
    </Base>
  );
}

/** Sliders: settings (same metaphor as KDP's settings icon). */
export function SettingsIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m1.8 5h12.4M1.8 11h12.4" />
      <circle cx="10" cy="5" r="2" fill="var(--surface)" />
      <circle cx="5.8" cy="11" r="2" fill="var(--surface)" />
    </Base>
  );
}

/** Start a stopped session (filled play triangle). */
export function PlayIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M6 3.8v8.4L12.8 8z" fill="currentColor" />
    </Base>
  );
}

/** Stop a running session (filled square). */
export function StopIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" />
    </Base>
  );
}

/** Light theme: a sun. */
export function SunIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="8" cy="8" r="2.6" />
      <path d="M8 1.2v2M8 12.8v2M1.2 8h2M12.8 8h2m-9.6-4.8 1.4 1.4m6.6 6.8 1.4 1.4m.2-9.6-1.4 1.4m-6.6 6.8-1.4 1.4" />
    </Base>
  );
}

/** Dark theme: a crescent moon. */
export function MoonIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12.9 10.1A5.9 5.9 0 0 1 5.9 3.1a5.9 5.9 0 1 0 7 7Z" />
    </Base>
  );
}

/** Follow the system theme: a monitor. */
export function MonitorIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="2" y="2.8" width="12" height="8.2" rx="2" />
      <path d="M8 11v2.1M5.8 13.6h4.4" />
    </Base>
  );
}

/** A shop front: the Marketplace. */
export function StoreIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M2.75 7.5v5.75h10.5V7.5M1.75 6l1.5-3.25h9.5L14.25 6M6.5 13.25v-3h3v3" />
      <path d="M1.75 6a2.08 2.08 0 0 0 4.16 0 2.08 2.08 0 0 0 4.17 0 2.08 2.08 0 0 0 4.17 0Z" />
    </Base>
  );
}

/** The pointer of a bot in its browser. Its tip is at the top left corner. */
export function PointerIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M1 1l4.8 13 2.1-5.1L13 6.8z" />
    </Base>
  );
}

/** A list of steps being done: a skill. */
export function SkillIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M2.5 4.25 3.5 5.25l2-2.25M2.5 9.25l1 1 2-2.25M2.5 13.5h3M8 4.25h5.5M8 9h5.5M8 13.5h5.5" />
    </Base>
  );
}

/** Arrow pointing left: back. */
export function ArrowLeftIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12.8 8H3.2M7.2 3.9 3 8l4.2 4.1" />
    </Base>
  );
}

/** Arrow pointing right: forward. */
export function ArrowRightIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M3.2 8h9.6M8.8 3.9 13 8l-4.2 4.1" />
    </Base>
  );
}

/** A globe: the web, a browser. */
export function KeyIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="5" cy="11" r="3.5" />
      <path d="M7.5 8.5 14 2M11 5l2.5 2.5" />
    </Base>
  );
}

export function GlobeIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="8" cy="8" r="6.1" />
      <path d="M2.2 6.4h11.6M2.5 10h11M8 1.9C6.4 3.6 5.6 5.6 5.6 8s.8 4.4 2.4 6.1c1.6-1.7 2.4-3.7 2.4-6.1S9.6 3.6 8 1.9Z" />
    </Base>
  );
}

/** A bookmark ribbon: keep this address. */
export function BookmarkIcon({ filled = false, ...props }: IconProps & { filled?: boolean }) {
  return (
    <Base {...props} fill={filled ? 'currentColor' : 'none'}>
      <path d="M4.8 2.2h6.4v11.3l-3.2-2.7-3.2 2.7z" />
    </Base>
  );
}

/** Two arrows chasing round: refresh / reload. */
export function RefreshIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m13.2 8.4a5.2 5.2 0 1 1-1.4-3.7" />
      <path d="m11.6 1.9v3.1h3.1" />
    </Base>
  );
}

/** Info badge: circle with "i". */
export function InfoIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="8" cy="8" r="6.2" />
      <circle cx="8" cy="4.7" r=".9" fill="currentColor" stroke="none" />
      <path d="M8 7.3v4.2" />
    </Base>
  );
}

/** Notification bell; filled when something is waiting. */
export function BellIcon({ filled = false, ...props }: IconProps & { filled?: boolean }) {
  return (
    <Base {...props}>
      <path
        d="M3.8 11.3h8.4l-.9-1.9V6.1a3.3 3.3 0 0 0-6.6 0v3.3z"
        fill={filled ? 'currentColor' : 'none'}
      />
      <circle cx="8" cy="2.9" r=".9" fill="currentColor" stroke="none" />
      <path d="m6.6 13.2a1.4 1.4 0 0 0 2.8 0" />
    </Base>
  );
}

/** Three dots: "more actions". */
export function MoreVerticalIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="8" cy="3.5" r="1" fill="currentColor" />
      <circle cx="8" cy="8" r="1" fill="currentColor" />
      <circle cx="8" cy="12.5" r="1" fill="currentColor" />
    </Base>
  );
}

export function MoreIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="3.5" cy="8" r="1" fill="currentColor" />
      <circle cx="8" cy="8" r="1" fill="currentColor" />
      <circle cx="12.5" cy="8" r="1" fill="currentColor" />
    </Base>
  );
}

/** Pause (two bars). */
export function PauseIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="4" y="3.5" width="2.5" height="9" rx="0.75" fill="currentColor" stroke="none" />
      <rect x="9.5" y="3.5" width="2.5" height="9" rx="0.75" fill="currentColor" stroke="none" />
    </Base>
  );
}

/** Delete: a bin. */
export function TrashIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4M6.75 6.5v4.5M9.25 6.5v4.5" />
    </Base>
  );
}

/** Change something written: a pencil. */
export function PencilIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M10.5 3.5l2 2-7 7-2.5.5.5-2.5zM9 5l2 2" />
    </Base>
  );
}

/** Go on from here in another thread: one line that becomes two. */
export function BranchIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" />
      <path d="M4.5 5v6M11.5 7c0 2.5-2.5 2.5-6 3.2" />
    </Base>
  );
}

/** Copy: two sheets. */
export function CopyIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" />
    </Base>
  );
}

/** Done / confirm: a check mark. */
export function CheckIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m3.3 8.9 2.9 2.9 6.6-6.9" />
    </Base>
  );
}

/** Download: an arrow down onto a tray. */
export function DownloadIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M8 2.2v7.9" />
      <path d="m4.7 7.3 3.3 3.2 3.3-3" />
      <path d="M2.8 12.4h10.4" />
    </Base>
  );
}

/** Link two things: a chain of two rounded links. */
export function LinkIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m6.7 9.3 2.6-2.6" />
      <path d="m7.8 4.2 1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1" />
      <path d="m8.2 11.8-1 1a2.5 2.5 0 0 1-3.5-3.5l1-1" />
    </Base>
  );
}

/** Three lines: opens or collapses the guide. */
export function MenuIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
    </Base>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.4 10.4 3.1 3.1" />
    </Base>
  );
}

/** Two people side by side: the project's agents. */
export function TeamIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="6" cy="5.5" r="2.5" />
      <path d="M1.5 13.5a4.5 4.5 0 0 1 9 0" />
      <path d="M10.5 3.2a2.5 2.5 0 0 1 0 4.6M12 9.6a4.5 4.5 0 0 1 2.5 3.9" />
    </Base>
  );
}

/** A main dot with a smaller one hanging off it: work handed to a subagent. */
export function SubagentIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="4.5" cy="4" r="2.2" />
      <circle cx="11.5" cy="11.5" r="2.2" />
      <path d="M4.5 6.2v3.3a2 2 0 0 0 2 2h2.8" />
    </Base>
  );
}

/** Microphone: voice dictation into a message box (input only). */
/** The robot of Screen Use. */
export function RobotIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="2.5" y="4.75" width="11" height="8.5" rx="3" />
      <path d="M8 4.75V2.5M6 8.25v1.25M10 8.25v1.25" />
    </Base>
  );
}

export function MicIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="6" y="1.8" width="4" height="6.8" rx="2" />
      <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.2M5.5 14.2h5" />
    </Base>
  );
}

/** Left pane toggle: show or hide the bot list on desktop. */
export function SidebarIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6 2.5v11" />
    </Base>
  );
}

/** Downward arrow: jump to the latest message. */
export function ArrowDownIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M8 3v10M4 9l4 4 4-4" />
    </Base>
  );
}

/** Small left chevron: previous image or step. */
export function ChevronLeftIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M10 3.5 5.5 8 10 12.5" />
    </Base>
  );
}

/** Small right chevron: rotates open inside disclosure summaries. */
export function ChevronRightIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M6 3.5 10.5 8 6 12.5" />
    </Base>
  );
}

/** Small downward chevron: menu or picker trigger. */
export function ChevronDownIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M3.5 6 8 10.5 12.5 6" />
    </Base>
  );
}

/** Add something new: a plus cross. */
export function PlusIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M8 3v10M3 8h10" />
    </Base>
  );
}

/** Upward arrow: move an item up in a list. */
export function ArrowUpIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M8 13V3M4 7l4-4 4 4" />
    </Base>
  );
}

/** Hash mark: a channel with several bots. */
export function ChannelIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M5.5 2.5l-1 11M11.5 2.5l-1 11M2.5 6h11M2 10h11" />
    </Base>
  );
}

/** Clock face: scheduled routines. */
export function ClockIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.8V8l2.2 1.5" />
    </Base>
  );
}

/** Power plug: connected tools and other apps. */
export function PlugIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M6 2.5v3M10 2.5v3M4.5 5.5h7v2a3.5 3.5 0 0 1-7 0zM8 11v2.5" />
    </Base>
  );
}

/** Shield outline: rules, approvals and checks. */
export function ShieldIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M8 2l5 2v4c0 3.2-2.2 5.2-5 6-2.8-.8-5-2.8-5-6V4z" />
    </Base>
  );
}

/** Pulse line: team activity and usage. */
export function ActivityIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M1.5 8.5h3l1.7-4.5 2.6 8 1.7-3.5h4" />
    </Base>
  );
}

/** Single folder: bot group or folder move. */
export function FolderIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3H6l1.5 1.5h5A1.5 1.5 0 0 1 14 6v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12z" />
    </Base>
  );
}

/** Eye: show a hidden bot in the list. */
export function EyeIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M1.5 8s2.5-4 6.5-4 6.5 4 6.5 4-2.5 4-6.5 4-6.5-4-6.5-4z" />
      <circle cx="8" cy="8" r="1.8" />
    </Base>
  );
}

/** Crossed-out eye: hide a bot from the list. */
export function EyeOffIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M2.5 2.5l11 11M6.6 4.2A6.6 6.6 0 0 1 8 4c4 0 6.5 4 6.5 4a11 11 0 0 1-2.2 2.6M4.4 5.7A11 11 0 0 0 1.5 8s2.5 4 6.5 4c.9 0 1.7-.2 2.4-.5" />
    </Base>
  );
}

/** Archive box: archived threads and backups. */
export function ArchiveIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="2" y="2.5" width="12" height="3" rx="0.8" />
      <path d="M3 5.5v7a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-7M6.5 8.5h3" />
    </Base>
  );
}

/** Speech bubble: a chat or thread. */
export function MessageIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M2.5 4A1.5 1.5 0 0 1 4 2.5h8A1.5 1.5 0 0 1 13.5 4v6A1.5 1.5 0 0 1 12 11.5H6l-3.5 2.5z" />
    </Base>
  );
}

/** Sparkles: tidy up or make room in a chat. */
export function SparklesIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M8 2.2l1.2 3.8L13 7.2l-3.8 1.2L8 12.2l-1.2-3.8L3 7.2l3.8-1.2zM12.8 11l.4 1.3 1.3.4-1.3.4-.4 1.3-.4-1.3-1.3-.4 1.3-.4z" />
    </Base>
  );
}

/** Box with top-right arrow: open a project or external page. */
export function ExternalLinkIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M9.5 2.5h4v4M13.5 2.5l-5.5 5.5M12 9v3.5a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1H7" />
    </Base>
  );
}

/** Keyboard outline: keyboard shortcuts. */
export function KeyboardIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="1.5" y="4" width="13" height="8" rx="1.5" />
      <path d="M4.5 6.8h.5M7.5 6.8h.5M10.5 6.8h.5M5 9.5h6" />
    </Base>
  );
}

/** Help badge: circle with "?". */
export function HelpIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="8" cy="8" r="6" />
      <path d="M6.25 6.2a1.85 1.85 0 1 1 2.75 1.62c-.62.35-1 .76-1 1.43v.25M8 11.4v.3" />
    </Base>
  );
}

/** Picture frame: attach or add images. */
export function ImageIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <circle cx="6" cy="6.5" r="1" fill="currentColor" stroke="none" />
      <path d="M3 12l3.5-3.5 2.5 2.5 1.5-1.5L13.5 12" />
    </Base>
  );
}

/** Four outward corners: expand or maximise a pane. */
export function MaximizeIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M6 2.5H2.5V6M10 2.5h3.5V6M2.5 10v3.5H6M13.5 10v3.5H10" />
    </Base>
  );
}

/** Four inward corners: restore a maximised pane. */
export function MinimizeIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M2.5 6H6V2.5M13.5 6H10V2.5M6 13.5V10H2.5M10 13.5V10h3.5" />
    </Base>
  );
}

/** Split window: open or show a session inside a workspace pane. */
export function PaneIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M9.5 2.5v11M2 6.5h7.5" />
    </Base>
  );
}

/** Paperclip: attach files or pictures to a message. */
export function PaperclipIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12.5 7.5l-4.7 4.7a3 3 0 0 1-4.2-4.2l4.9-4.9a2 2 0 0 1 2.8 2.8l-4.8 4.8a1 1 0 0 1-1.4-1.4l4.4-4.4" />
    </Base>
  );
}

/** Spanner: a tool or command step taken during a turn. */
export function WrenchIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M10.8 2.4a3.2 3.2 0 0 0-3.7 4.4L3 10.9a1.5 1.5 0 0 0 2.1 2.1l4.1-4.1a3.2 3.2 0 0 0 4.4-3.7l-1.9 1.9-1.8-.3-.3-1.8z" />
    </Base>
  );
}
