import { describe, expect, it } from "vitest";
import { type TranslationKey, translate } from "../src/renderer/src/i18n/core.js";
import { en } from "../src/renderer/src/i18n/en.js";
import { zhCN } from "../src/renderer/src/i18n/zh-CN.js";

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{\{([a-zA-Z0-9_]+)\}\}/g) ?? [];
  return [...matches].sort();
}

describe("Workbench i18n dictionaries & interpolation", () => {
  it("keeps zh-CN and en keys 100% aligned with non-empty strings", () => {
    const enKeys = Object.keys(en).sort();
    const zhKeys = Object.keys(zhCN).sort();
    expect(zhKeys).toEqual(enKeys);

    for (const key of enKeys as TranslationKey[]) {
      expect(en[key].trim().length, `empty en key: ${key}`).toBeGreaterThan(0);
      expect(zhCN[key].trim().length, `empty zh-CN key: ${key}`).toBeGreaterThan(0);
    }
  });

  it("matches every {{placeholder}} token identically across both locales", () => {
    for (const key of Object.keys(en) as TranslationKey[]) {
      expect(extractPlaceholders(zhCN[key]), `placeholder mismatch for key: ${key}`).toEqual(
        extractPlaceholders(en[key]),
      );
    }
  });

  it("interpolates parameters accurately in both zh-CN and en", () => {
    expect(translate("zh-CN", "canvas.statusReadyMs", { ms: 42 })).toBe("就绪 · 42ms");
    expect(translate("en", "canvas.statusReadyMs", { ms: 42 })).toBe("Ready · 42ms");
    expect(
      translate("zh-CN", "store.projectCreated", {
        id: "crm",
        dsId: "acme",
        dsVersion: "0.1.0",
      }),
    ).toBe("已创建 Pure-UI 项目“crm”，绑定至 acme@0.1.0。");
    expect(
      translate("en", "store.projectCreated", {
        id: "crm",
        dsId: "acme",
        dsVersion: "0.1.0",
      }),
    ).toBe("Created pure-UI Project “crm” pinned to acme@0.1.0.");
  });
});
