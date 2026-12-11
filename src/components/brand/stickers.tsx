import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { LOGO_PATH, LOGO_SYMBOL_ID, LOGO_VIEWBOX } from "./logo";

/**
 * Holographic sticker accents, drawn in the style of the Bousla poster
 * stickers (white die-cut border, iridescent fill, plum line icons).
 * Purely decorative: aria-hidden.
 */
export type StickerIcon = "compass" | "mic" | "pencil" | "arrow" | "bolt" | "smile" | "exclaim" | "handshake" | "ticket";

const ICONS: Record<StickerIcon, { shape: string; icon: React.ReactNode }> = {
  compass: {
    shape: "M60 6a54 54 0 1 1 0 108A54 54 0 0 1 60 6Z",
    icon: (
      <>
        <circle cx="60" cy="60" r="36" />
        <circle cx="60" cy="60" r="28" />
        <path d="M60 30 66 54 90 60 66 66 60 90 54 66 30 60 54 54Z" fill="var(--color-plum)" />
        <circle cx="60" cy="60" r="5" fill="#fff" />
      </>
    ),
  },
  mic: {
    shape: "M44 8h32a22 22 0 0 1 22 22v8a22 22 0 0 1-14 20.5L76 108a8 8 0 0 1-8 6H52a8 8 0 0 1-8-6l-8-49.5A22 22 0 0 1 22 38v-8A22 22 0 0 1 44 8Z",
    icon: (
      <>
        <rect x="36" y="16" width="48" height="40" rx="20" />
        <path d="M42 36h36M44 56l6 46h20l6-46" />
        <circle cx="60" cy="78" r="4" fill="var(--color-plum)" />
      </>
    ),
  },
  pencil: {
    shape: "M80 6l34 34-70 70H10V76Z",
    icon: (
      <>
        <path d="M78 18 102 42 46 98H22V74Z" />
        <path d="M66 30 90 54M22 74l24 24M30 90l-6 6" />
        <path d="M58 46 38 66M70 50 50 70" />
      </>
    ),
  },
  arrow: {
    shape: "M8 44h56V14l50 46-50 46V76H8Z",
    icon: <path d="M18 52h54V32l30 28-30 28V68H18Z" />,
  },
  bolt: {
    shape: "M68 4 18 68h34l-12 48 64-72H68l12-40Z",
    icon: <path d="M64 16 32 60h26l-8 36 40-46H64l8-34Z" fill="var(--color-lavender)" />,
  },
  smile: {
    shape: "M26 10h68a18 18 0 0 1 18 18v64a18 18 0 0 1-18 18H26A18 18 0 0 1 8 92V28a18 18 0 0 1 18-18Z",
    icon: (
      <>
        <path d="M36 50q6-10 12 0M72 50q6-10 12 0" />
        <path d="M36 72q24 22 48 0" />
      </>
    ),
  },
  exclaim: {
    shape: "M44 4h32l-4 74H48ZM60 84a16 16 0 1 1 0 32 16 16 0 0 1 0-32Z",
    icon: (
      <>
        <path d="M52 14h16l-3 54H55Z" fill="var(--color-plum)" />
        <circle cx="60" cy="100" r="8" fill="var(--color-plum)" />
      </>
    ),
  },
  handshake: {
    shape: "M14 40 44 18l18 10 18-10 30 22v30L66 106H54L14 70Z",
    icon: (
      <>
        <path d="M24 46 44 30l18 10 18-10 20 16" />
        <path d="M62 40 46 56q-6 6 0 10t12-2l10-8 22 18M34 70l12 12M44 62l14 14M58 84l6 6" />
      </>
    ),
  },
  ticket: {
    shape: "M10 26h100v22a12 12 0 0 0 0 24v22H10V72a12 12 0 0 0 0-24Z",
    icon: (
      <>
        <path d="M20 36h80v14a10 10 0 0 0 0 20v14H20V70a10 10 0 0 0 0-20Z" />
        <path d="M76 38v44" strokeDasharray="5 6" />
      </>
    ),
  },
};

interface StickerProps {
  icon: StickerIcon;
  className?: string;
  rotate?: number;
  /** Pop in on load, then float. */
  float?: boolean;
  /** Pop-in delay in ms (with `float`). */
  delay?: number;
  /** Scroll parallax factor, e.g. -0.12 (moves up as you scroll). */
  parallax?: number;
  /** Wiggle when hovered (or when a parent `.group` is hovered). */
  wiggle?: boolean;
  style?: CSSProperties;
}

export function Sticker({ icon, className, rotate = 0, float = false, delay = 0, parallax, wiggle = false, style }: StickerProps) {
  const { shape, icon: glyph } = ICONS[icon];
  return (
    <svg
      viewBox="-8 -8 136 136"
      aria-hidden
      focusable="false"
      className={cn(
        "drop-shadow-[0_6px_0_rgba(26,0,102,0.35)]",
        float && "sticker-float",
        wiggle && "sticker-wiggle",
        parallax !== undefined && "parallax",
        className,
      )}
      style={
        {
          "--r": `${rotate}deg`,
          "--pd": `${delay}ms`,
          ...(parallax !== undefined ? { "--px": parallax } : {}),
          transform: `rotate(${rotate}deg)`,
          ...style,
        } as CSSProperties
      }
    >
      <path d={shape} fill="#fff" stroke="#fff" strokeWidth="16" strokeLinejoin="round" />
      <path d={shape} fill="url(#bousla-holo)" />
      <g fill="none" stroke="var(--color-plum)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
        {glyph}
      </g>
    </svg>
  );
}

/** Shared gradient defs, rendered once in the root layout. */
export function BrandSvgDefs() {
  return (
    <svg aria-hidden focusable="false" width="0" height="0" style={{ position: "absolute" }}>
      <defs>
        <linearGradient id="bousla-holo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d8d6ff" />
          <stop offset="0.25" stopColor="#c8f3ef" />
          <stop offset="0.5" stopColor="#ffd3f3" />
          <stop offset="0.72" stopColor="#fff2c9" />
          <stop offset="1" stopColor="#cfd2ff" />
        </linearGradient>
        <symbol id={LOGO_SYMBOL_ID} viewBox={LOGO_VIEWBOX}>
          <path fillRule="evenodd" d={LOGO_PATH} />
        </symbol>
      </defs>
    </svg>
  );
}
