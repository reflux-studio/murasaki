import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

export type MurasakiSkillId =
  | "ds-extract"
  | "ds-author"
  | "design-page"
  | "design-deck"
  | "design-audit"
  | "design-promote"
  | "design-handoff";

export interface MurasakiSkillEntry {
  id: MurasakiSkillId;
  title: string;
  stage: "extract" | "author" | "design" | "audit" | "promote" | "handoff";
  description: string;
  skillFilePath: string;
}

const SKILLS_ROOT = path.resolve(import.meta.dirname, "../skills");

export const BUNDLED_SKILLS: MurasakiSkillEntry[] = [
  {
    id: "ds-extract",
    title: "Design System Extraction",
    stage: "extract",
    description:
      "Scan a local Production Repo to extract W3C DTCG Tokens, global CSS overrides, pure-UI Visual Twins, and Exemplars into a DesignSystem Sandbox.",
    skillFilePath: path.join(SKILLS_ROOT, "ds-extract", "SKILL.md"),
  },
  {
    id: "ds-author",
    title: "Design System Authoring & Extension",
    stage: "author",
    description:
      "Author greenfield DesignSystem layers or derive missing Product Components (such as Drawer) and Patterns before assembling new business pages.",
    skillFilePath: path.join(SKILLS_ROOT, "ds-author", "SKILL.md"),
  },
  {
    id: "design-page",
    title: "1-to-N Page Design",
    stage: "design",
    description:
      "Design requirement N+1 inside an isolated Draft worktree by querying Foundation, Tokens, Product Components, Patterns, Exemplars, and Accepted DDRs first.",
    skillFilePath: path.join(SKILLS_ROOT, "design-page", "SKILL.md"),
  },
  {
    id: "design-deck",
    title: "Slide Decks & Visual Posters",
    stage: "design",
    description:
      "Design multi-slide 16:9 PPT/Keynote decks arranged in a Canvas grid and 3:4 campaign poster series with borderless Present Mode playback.",
    skillFilePath: path.join(SKILLS_ROOT, "design-deck", "SKILL.md"),
  },
  {
    id: "design-audit",
    title: "Cross-Page Consistency Audit",
    stage: "audit",
    description:
      "Run Baseline Audit and perform semantic consistency verification against component usage rules, Accepted DDRs, and Exemplars without high-false-positive blocking.",
    skillFilePath: path.join(SKILLS_ROOT, "design-audit", "SKILL.md"),
  },
  {
    id: "design-promote",
    title: "Review Synthesis & Explicit Promote",
    stage: "promote",
    description:
      "Synthesize review feedback and DS Delta into clean Proposed DDR, Product Component, or Pattern entries while marking superseded decisions and isolating one-off Exceptions.",
    skillFilePath: path.join(SKILLS_ROOT, "design-promote", "SKILL.md"),
  },
  {
    id: "design-handoff",
    title: "Production Repo Handoff",
    stage: "handoff",
    description:
      "Guide production coding agents via Murasaki MCP and exported HANDOFF.json to wire pure-UI pages to real APIs, stores, and target platform primitives.",
    skillFilePath: path.join(SKILLS_ROOT, "design-handoff", "SKILL.md"),
  },
];

export function listBundledSkills(): MurasakiSkillEntry[] {
  return BUNDLED_SKILLS;
}

export async function readBundledSkill(id: MurasakiSkillId): Promise<string> {
  const entry = BUNDLED_SKILLS.find((skill) => skill.id === id);
  if (!entry || !existsSync(entry.skillFilePath)) {
    throw new Error(`Bundled Murasaki skill "${id}" was not found.`);
  }
  return readFile(entry.skillFilePath, "utf8");
}
