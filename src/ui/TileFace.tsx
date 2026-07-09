"use client";
import React from "react";
import type { Tile } from "@/engine/tiles";

/**
 * TileFace — Laura's approved tile art (Session D decisions):
 * white faces, flat colored glyphs; green Bams / red Craks / blue Dots;
 * dragons are open-mouthed dragon faces; Soap is a soap bar with bubbles;
 * Joker is a clown; Flower is a bouquet; backs are mustard yellow.
 */

const SUIT_COLOR = { B: "#2e7d32", C: "#b3261e", D: "#1c5fa8" } as const;
const SUIT_NAME = { B: "Bam", C: "Crak", D: "Dot" } as const;

function DragonFace({ color, dark, light }: { color: string; dark: string; light: string }) {
  return (
    <g>
      <path d="M32 16 q-13 3 -15 18 q-1 11 7 18 l5 -3 q-5 -7 -3 -13 q2 -10 10 -12 z" fill={color} />
      <path d="M32 16 q13 3 15 18 q1 7 -2 12 l-6 -3 q3 -5 1 -10 q-2 -10 -10 -12 z" fill={color} />
      <circle cx="24" cy="38" r="3.4" fill={dark} />
      <circle cx="40" cy="38" r="3.4" fill={dark} />
      <path d="M17 52 q15 -7 30 0 l-3 15 q-5 -4 -8 0 q-4 -4 -7 0 q-4 -4 -9 -1 z" fill={color} opacity="0.85" />
      <path d="M21 53 l3 6 l3 -7 M43 53 l-3 6 l-3 -7" fill={light} stroke={light} strokeWidth="1" />
      <path d="M20 14 l-5 -8 l8 3 M44 14 l5 -8 l-8 3" fill={dark} />
    </g>
  );
}

export function TileFace({
  tile, back = false, width = 44, selected = false, onClick, title,
}: {
  tile?: Tile; back?: boolean; width?: number; selected?: boolean;
  onClick?: () => void; title?: string;
}) {
  const h = Math.round(width * 1.4);
  const label = title ?? (back ? "Tile back" : tile ? tileLabel(tile) : "Tile");
  const body = back || !tile ? (
    <g>
      <rect x="2" y="2" width="60" height="82" rx="7" fill="#C9A227" stroke="#7a5a10" strokeWidth="2.5" />
      <rect x="10" y="10" width="44" height="66" rx="4" fill="none" stroke="#f2e2b0" strokeWidth="2" />
    </g>
  ) : (
    <g>
      <rect x="2" y="2" width="60" height="82" rx="7" fill="#fdfcf7" stroke={selected ? "#1c5fa8" : "#b9b2a0"} strokeWidth={selected ? 3 : 1.6} />
      {tileGlyph(tile)}
    </g>
  );
  return (
    <svg
      viewBox="0 0 64 86" width={width} height={h} role={onClick ? "button" : "img"}
      aria-label={label} tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={onClick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } } : undefined}
      style={{
        cursor: onClick ? "pointer" : "default", flex: "0 0 auto",
        transform: selected ? "translateY(-8px)" : undefined, transition: "transform .12s",
      }}
    >
      <title>{label}</title>
      {body}
    </svg>
  );
}

export function tileLabel(t: Tile): string {
  switch (t.kind) {
    case "suit": return `${t.num} ${SUIT_NAME[t.suit]}`;
    case "wind": return `${t.dir} Wind`;
    case "dragon": return t.color === "R" ? "Red Dragon" : t.color === "G" ? "Green Dragon" : "Soap";
    case "flower": return "Flower";
    case "joker": return "Joker";
  }
}

function tileGlyph(t: Tile): React.ReactNode {
  if (t.kind === "suit") {
    const c = SUIT_COLOR[t.suit];
    return (
      <g>
        <text x="32" y="42" textAnchor="middle" fontSize="30" fontWeight="700" fill={c} fontFamily="Georgia, serif">{t.num}</text>
        {t.suit === "B" && (
          <g stroke={c} strokeWidth="4" strokeLinecap="round">
            <line x1="20" y1="56" x2="20" y2="72" /><line x1="32" y1="56" x2="32" y2="72" /><line x1="44" y1="56" x2="44" y2="72" />
          </g>
        )}
        {t.suit === "C" && (
          <text x="32" y="72" textAnchor="middle" fontSize="20" fill={c} fontFamily="serif">萬</text>
        )}
        {t.suit === "D" && (
          <g fill="none" stroke={c} strokeWidth="3">
            <circle cx="22" cy="64" r="6" /><circle cx="42" cy="64" r="6" />
          </g>
        )}
      </g>
    );
  }
  if (t.kind === "wind") {
    return <text x="32" y="56" textAnchor="middle" fontSize="36" fontWeight="700" fill="#33302a" fontFamily="Georgia, serif">{t.dir}</text>;
  }
  if (t.kind === "dragon") {
    if (t.color === "R") return <DragonFace color="#b3261e" dark="#5c120e" light="#fbe6e4" />;
    if (t.color === "G") return <DragonFace color="#2e7d32" dark="#123c15" light="#e3f2e4" />;
    return (
      <g>
        <rect x="12" y="44" width="40" height="22" rx="8" fill="#cfe3f7" stroke="#1c5fa8" strokeWidth="2" />
        <path d="M17 54 q8 -4 15 0 q8 4 16 0" fill="none" stroke="#1c5fa8" strokeWidth="1.4" />
        <circle cx="24" cy="28" r="7" fill="none" stroke="#4b8fd4" strokeWidth="2" />
        <circle cx="40" cy="20" r="5" fill="none" stroke="#4b8fd4" strokeWidth="2" />
        <circle cx="46" cy="34" r="3.6" fill="none" stroke="#4b8fd4" strokeWidth="2" />
      </g>
    );
  }
  if (t.kind === "flower") {
    return (
      <g>
        <path d="M22 62 l10 -24 M32 62 l0 -26 M42 62 l-10 -24" stroke="#2e7d32" strokeWidth="2" fill="none" />
        <path d="M22 60 l20 0 l-4 14 l-12 0 z" fill="#f0cf85" stroke="#8a6a1c" strokeWidth="1.4" />
        <circle cx="21" cy="32" r="6" fill="#d4537e" /><circle cx="32" cy="24" r="7" fill="#d85a30" /><circle cx="43" cy="32" r="6" fill="#7f77dd" />
        <circle cx="21" cy="32" r="2.2" fill="#fdf3d8" /><circle cx="32" cy="24" r="2.6" fill="#fdf3d8" /><circle cx="43" cy="32" r="2.2" fill="#fdf3d8" />
      </g>
    );
  }
  // joker → clown
  return (
    <g>
      <circle cx="32" cy="50" r="18" fill="none" stroke="#33302a" strokeWidth="2" />
      <path d="M15 39 q17 -12 34 0 l-5 -17 q-12 -7 -24 0 z" fill="#534AB7" />
      <circle cx="32" cy="18" r="4.4" fill="#d4537e" />
      <circle cx="14" cy="47" r="6" fill="#d85a30" /><circle cx="50" cy="47" r="6" fill="#d85a30" />
      <circle cx="25" cy="46" r="2.2" fill="#33302a" /><circle cx="39" cy="46" r="2.2" fill="#33302a" />
      <circle cx="32" cy="54" r="4.4" fill="#e24b4a" />
      <path d="M22 60 q10 8 20 0" fill="none" stroke="#b3261e" strokeWidth="2.4" strokeLinecap="round" />
    </g>
  );
}
