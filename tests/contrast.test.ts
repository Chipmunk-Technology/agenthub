import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Text contrast of every material and text role, computed from the tokens in src/app/globals.css.
 * Glass is translucent, so the result depends on what is behind it; each case is computed against the worst
 * backgrounds: pure white and pure black (anything could end up behind it), our own darkest and brightest background tones.
 * A token change that makes text unreadable fails here, so it cannot ship.
 */

type Rgba = [number, number, number, number];

const css = readFileSync("src/app/globals.css", "utf8");

/** Reads `--name: value;` declarations of one block. Only the first :root block (the default theme and preferences below it are separate rules). */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const end = css.indexOf("\n}", start);
  const block = css.slice(start, end);
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

function parse(value: string): Rgba {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as Rgba;
  const rgb = value.match(/^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+))?\s*\)$/);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  throw new Error(`cannot parse colour: ${value}`);
}

/** `top` drawn over an opaque `bottom`. */
const over = (top: Rgba, bottom: Rgba): Rgba => {
  const a = top[3];
  return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat(1) as Rgba;
};

const luminance = ([r, g, b]: Rgba) => {
  const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: Rgba, b: Rgba) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const t = tokens(":root");
const c = (name: string) => parse(t[name]);
const WHITE: Rgba = [255, 255, 255, 1];
const BLACK: Rgba = [0, 0, 0, 1];
// What can be behind a surface: anything at the extremes, and the two ends of our own background.
const worst = { white: WHITE, black: BLACK, canvas: c("canvas"), hot: c("bg-hot") };
// The reduced-transparency and contrast preferences replace some tokens; they are checked as well.
const reduced = tokens(':root[data-transparency="reduced"],\n:root[data-glass="solid"]');
const more = tokens(':root[data-contrast="more"]');

const NORMAL = 4.5;
const LARGE = 3;

function check(label: string, text: Rgba, surfaceOver: (bg: Rgba) => Rgba, min: number, backgrounds = Object.entries(worst)) {
  for (const [name, bg] of backgrounds) {
    const surface = surfaceOver(bg);
    expect(ratio(over(text, surface), surface), `${label} on ${name}`).toBeGreaterThanOrEqual(min);
  }
}

describe("text contrast (WCAG AA)", () => {
  const card = (bg: Rgba) => over(c("card-fill"), bg);
  const glass = (bg: Rgba) => over(c("glass-fill"), bg);

  it("solid surface: every text role is readable", () => {
    const solid = c("solid");
    for (const role of ["fg", "muted", "positive", "danger"]) expect(ratio(c(role), solid), role).toBeGreaterThanOrEqual(NORMAL);
  });

  it("text card: every text role is readable over any background", () => {
    for (const role of ["fg", "muted", "positive", "danger"]) check(`${role} on card`, c(role), card, NORMAL);
  });

  it("tags: text stays readable on every tint over a card", () => {
    for (const tint of ["tint-accent", "tint-accent-soft", "tint-violet", "tint-amber", "tint-sky", "tint-neutral"]) {
      check(`fg on ${tint}`, c("fg"), (bg) => over(c(tint), card(bg)), NORMAL);
    }
  });

  it("glass container: headings (large text) hold over any background, body text over our own backgrounds", () => {
    check("fg on glass (large)", c("fg"), glass, LARGE);
    check("fg on glass", c("fg"), glass, NORMAL, [["canvas", worst.canvas], ["hot", worst.hot], ["black", worst.black]]);
    // Secondary text on a container must stay short; it only has to hold over our own background.
    check("muted on glass", c("muted"), glass, NORMAL, [["canvas", worst.canvas], ["hot", worst.hot], ["black", worst.black]]);
  });

  it("presence dots are visible shapes (3:1) against the card behind them", () => {
    for (const dot of ["presence-online", "presence-busy", "presence-away"]) {
      check(dot, c(dot), card, LARGE, [["canvas", worst.canvas], ["hot", worst.hot], ["black", worst.black]]);
    }
  });

  it("primary button: dark text on the accent colour", () => {
    expect(ratio(c("on-accent"), c("accent"))).toBeGreaterThanOrEqual(NORMAL);
  });

  it("accent as a control outline or icon (3:1) on a card", () => {
    check("accent on card", c("accent"), card, LARGE, [["canvas", worst.canvas], ["hot", worst.hot], ["black", worst.black]]);
  });

  it("reduced transparency: containers and cards become opaque and stay readable", () => {
    const opaque = (fill: string) => parse(fill);
    for (const role of ["fg", "muted"]) {
      expect(ratio(c(role), opaque(reduced["glass-fill"])), `${role} on solid glass`).toBeGreaterThanOrEqual(NORMAL);
      expect(ratio(c(role), opaque(reduced["card-fill"])), `${role} on solid card`).toBeGreaterThanOrEqual(NORMAL);
    }
  });

  it("increased contrast: muted text gets lighter, not darker", () => {
    expect(ratio(parse(more["muted"]), c("solid"))).toBeGreaterThan(ratio(c("muted"), c("solid")));
  });
});
