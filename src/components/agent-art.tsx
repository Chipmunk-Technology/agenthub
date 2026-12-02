/**
 * Generative artwork for an agent card: the same id always gives the same picture, with no stored image.
 * Decorative only (aria-hidden), so its colours are generated here rather than taken from theme tokens;
 * tests/tokens.test.ts allows this file for that reason.
 */

const HUES = [18, 28, 345, 275, 195, 150];

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A small deterministic random sequence from a seed. */
function rng(seed: number) {
  let s = seed || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

export type Blob = { cx: number; cy: number; r: number; hue: number; opacity: number };

/** The shapes for an id. Pure, so it can be tested. */
export function artFor(id: string): { base: number; blobs: Blob[] } {
  const next = rng(hash(id));
  const base = HUES[Math.floor(next() * HUES.length)];
  const blobs = Array.from({ length: 4 }, (_, i): Blob => ({
    cx: Math.round(next() * 200),
    cy: Math.round(next() * 120),
    r: 30 + Math.round(next() * 50),
    hue: (base + (i % 2 ? 24 : -18) + 360) % 360,
    opacity: 0.35 + next() * 0.4,
  }));
  return { base, blobs };
}

export function AgentArt({ id, className }: { id: string; className?: string }) {
  const { base, blobs } = artFor(id);
  return (
    <svg viewBox="0 0 200 120" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden>
      <rect width="200" height="120" fill={`hsl(${base} 55% 14%)`} />
      {blobs.map((b, i) => (
        <circle key={i} cx={b.cx} cy={b.cy} r={b.r} fill={`hsl(${b.hue} 85% 55%)`} opacity={b.opacity} />
      ))}
    </svg>
  );
}
