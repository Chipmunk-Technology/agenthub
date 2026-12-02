import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Colours live in src/app/globals.css only. Components use the semantic utilities (bg-surface, text-fg, bg-accent ...),
 * so a theme change is one file, and the contrast test covers every colour that can reach the screen.
 */

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

// Brand and metadata values that are not theme colours.
const ALLOWED = [
  { file: "src/components/sidebar.tsx", why: "the logo mark" },
  { file: "src/components/agent-art.tsx", why: "generated decorative artwork, colours come from the agent id" },
  { file: "src/app/manifest.ts", why: "browser metadata: the window and splash colour of the installed app" },
  { file: "src/app/[locale]/layout.tsx", why: "browser theme colour metadata and the pre-paint script" },
];

const HEX = /#[0-9a-fA-F]{3,8}\b/;
const FUNCTIONAL = /\b(?:rgba?|hsla?|oklch|oklab)\(/;
const PALETTE = /\b(?:bg|text|border|ring|fill|stroke|from|to|via|outline|divide|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/;

describe("design tokens", () => {
  const sources = files("src").map((p) => p.replaceAll("\\", "/")).filter((p) => p !== "src/app/globals.css");

  it("finds the source files", () => {
    expect(sources.length).toBeGreaterThan(20);
  });

  it("no component carries its own colour value or raw palette class", () => {
    const offences: string[] = [];
    for (const file of sources) {
      if (ALLOWED.some((a) => a.file === file)) continue;
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (HEX.test(line) || FUNCTIONAL.test(line) || PALETTE.test(line)) offences.push(`${file}:${i + 1}: ${line.trim().slice(0, 100)}`);
        });
    }
    expect(offences, offences.join("\n")).toEqual([]);
  });
});
