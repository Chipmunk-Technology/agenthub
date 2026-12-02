import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defaultLocale, hasLocale, localizePath, negotiate, stripLocale } from "@/i18n/config";
import { createT, format } from "@/i18n/translate";
import en from "@/i18n/messages/en.json";
import zhHant from "@/i18n/messages/zh-Hant.json";

type Tree = { [k: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === "string") out[prefix + key] = value;
    else if ("other" in value && typeof value.other === "string") {
      out[`${prefix}${key}.one`] = String(value.one);
      out[`${prefix}${key}.other`] = value.other;
    } else Object.assign(out, flatten(value, `${prefix}${key}.`));
  }
  return out;
}

const zh = flatten(zhHant as Tree);
const enFlat = flatten(en as Tree);
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const CJK = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/;

describe("messages", () => {
  it("the files are plain UTF-8 without a byte order mark (the bundler rejects it)", () => {
    for (const file of ["en", "zh-Hant"]) expect(readFileSync(`src/i18n/messages/${file}.json`)[0], file).toBe(0x7b);
  });

  it("English has exactly the keys Traditional Chinese has", () => {
    expect(Object.keys(enFlat).sort()).toEqual(Object.keys(zh).sort());
  });

  it("every message uses the same placeholders in both languages", () => {
    for (const key of Object.keys(zh)) expect(placeholders(enFlat[key]), key).toEqual(placeholders(zh[key]));
  });

  it("English messages are English: no Chinese characters, nothing empty", () => {
    for (const [key, value] of Object.entries(enFlat)) {
      expect(value.trim(), key).not.toBe("");
      expect(CJK.test(value), `${key}: ${value}`).toBe(false);
    }
  });

  it("every key built from parts at run time exists", () => {
    for (const field of ["transparency", "contrast", "glass"]) {
      expect(zh[`appearance.${field}.label`], field).toBeTruthy();
      expect(zh[`appearance.${field}.hint`], field).toBeTruthy();
    }
    const options = { transparency: ["auto", "normal", "reduced"], contrast: ["auto", "normal", "more"], glass: ["auto", "full", "lite", "solid"] };
    for (const [field, values] of Object.entries(options)) for (const v of values) expect(zh[`appearance.${field}.${v}`], `${field}.${v}`).toBeTruthy();
    for (const p of ["online", "busy", "away", "offline"]) expect(zh[`presence.${p}`]).toBeTruthy();
  });
});

describe("translation", () => {
  it("fills placeholders and picks the plural form", () => {
    expect(format("Hello {name}", { name: "Ada" })).toBe("Hello Ada");
    const t = createT({ n: { one: "{count} agent", other: "{count} agents" }, zero: "none" }, "en");
    expect(t("n" as never, { count: 1 })).toBe("1 agent");
    expect(t("n" as never, { count: 3 })).toBe("3 agents");
  });

  it("a missing key shows the key, so it is visible rather than blank", () => {
    expect(createT({}, "en")("nope" as never)).toBe("nope");
  });
});

describe("routing helpers", () => {
  it("the default language has no prefix and the others do, keeping query and hash", () => {
    expect(localizePath("/chat", "zh-Hant")).toBe("/chat");
    expect(localizePath("/chat", "en")).toBe("/en/chat");
    expect(localizePath("/", "en")).toBe("/en");
    expect(localizePath("/chat?x=1#top", "en")).toBe("/en/chat?x=1#top");
    expect(localizePath("https://example.com/a", "en")).toBe("https://example.com/a");
    expect(localizePath("//evil.example/a", "en")).toBe("//evil.example/a");
  });

  it("splits the prefix off, and knows a real prefix from a lookalike", () => {
    expect(stripLocale("/en/chat/abc")).toEqual({ locale: "en", path: "/chat/abc" });
    expect(stripLocale("/en")).toEqual({ locale: "en", path: "/" });
    expect(stripLocale("/english")).toEqual({ locale: null, path: "/english" });
    expect(stripLocale("/chat")).toEqual({ locale: null, path: "/chat" });
    expect(hasLocale("fr")).toBe(false);
  });

  it("picks a language from Accept-Language, with Chinese always Traditional", () => {
    expect(negotiate("en-US,en;q=0.9")).toBe("en");
    expect(negotiate("zh-HK,zh;q=0.9,en;q=0.5")).toBe("zh-Hant");
    expect(negotiate("zh-CN")).toBe("zh-Hant");
    expect(negotiate("fr-FR,en;q=0.5")).toBe("en");
    expect(negotiate("en;q=0.2,zh;q=0.9")).toBe("zh-Hant");
    expect(negotiate("fr")).toBe(defaultLocale);
    expect(negotiate(null)).toBe(defaultLocale);
  });
});

/**
 * Files whose user-facing text has been moved into the message files. The list only grows: as more of the app is
 * converted, add its files here, and the test stops text slipping back in. (Domain error messages are converted separately.)
 */
const MIGRATED = [
  "src/components/auth-form.tsx",
  "src/components/auth-client.ts",
  "src/components/password-forms.tsx",
  "src/components/security-settings.tsx",
  "src/components/push-settings.tsx",
  "src/components/pwa.tsx",
  "src/components/dev-login.tsx",
  "src/components/overlay.tsx",
  "src/components/kit.tsx",
  "src/components/forms.tsx",
  "src/components/chat-extras.tsx",
  "src/components/sidebar.tsx",
  "src/components/appearance-settings.tsx",
  "src/app/[locale]/layout.tsx",
  "src/app/[locale]/error.tsx",
  "src/app/[locale]/not-found.tsx",
  "src/app/[locale]/offline/page.tsx",
  "src/app/[locale]/(auth)/login/page.tsx",
  "src/app/[locale]/(auth)/register/page.tsx",
  "src/app/[locale]/(auth)/forgot-password/page.tsx",
  "src/app/[locale]/(auth)/reset-password/page.tsx",
  "src/app/[locale]/(auth)/suspended/page.tsx",
  "src/app/[locale]/(app)/settings/security/page.tsx",
];

describe("text lives in the message files", () => {
  for (const file of MIGRATED) {
    it(`${file} has no hard-coded Chinese`, () => {
      const code = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");
      const offending = code.split("\n").filter((line) => CJK.test(line));
      expect(offending).toEqual([]);
    });
  }
});
