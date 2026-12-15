import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

export type MurasakiSkillId =
  | "using-murasaki"
  | "design-discover"
  | "design-architect"
  | "design-craft"
  | "design-audit"
  | "design-revise"
  | "design-distill"
  | "design-extract"
  | "design-deck"
  | "design-handoff";

export interface MurasakiSkillEntry {
  id: MurasakiSkillId;
  title: string;
  stage:
    | "entry"
    | "discover"
    | "architect"
    | "craft"
    | "audit"
    | "revise"
    | "distill"
    | "standalone";
  description: string;
  skillFilePath: string;
}

const SKILLS_ROOT = path.resolve(import.meta.dirname, "../skills");

export const BUNDLED_SKILLS: MurasakiSkillEntry[] = [
  {
    id: "using-murasaki",
    title: "Murasaki Design Workflow Entry",
    stage: "entry",
    description:
      "Entry router for Murasaki: routes lightweight tweaks directly to Craft and full pages/products through Discover -> Architect -> Craft -> Audit -> Human UAT -> Distill (with Revise for rework).",
    skillFilePath: path.join(SKILLS_ROOT, "using-murasaki", "SKILL.md"),
  },
  {
    id: "design-discover",
    title: "Discover & Element Collages",
    stage: "discover",
    description:
      "Align surface mode, design dials, strictness, and reference DNA (study), then render 2-3 Element Collage frames inside an in-canvas choice group before full-page design.",
    skillFilePath: path.join(SKILLS_ROOT, "design-discover", "SKILL.md"),
  },
  {
    id: "design-architect",
    title: "Design Architecture & System Plan",
    stage: "architect",
    description:
      "Define 3-5 prioritized opinionated principles, signature perceptual patterns, anti-slop bans, user-action macrostructures, and specificity-scaled component reuse plans.",
    skillFilePath: path.join(SKILLS_ROOT, "design-architect", "SKILL.md"),
  },
  {
    id: "design-craft",
    title: "Craft & Visual Polish",
    stage: "craft",
    description:
      "Author pure-UI pages on the Murasaki Canvas using modern visual craft (OKLCH, tinted neutrals, 4/8pt rhythm, authentic copy, visual loudness, signature moments) and targeted craft verbs.",
    skillFilePath: path.join(SKILLS_ROOT, "design-craft", "SKILL.md"),
  },
  {
    id: "design-audit",
    title: "Page Sensor & Independent Subagent Audit",
    stage: "audit",
    description:
      "Run deterministic murasaki_check_page (floor/reflex/delta) and delegate an independent Design Director review via native Subagent before handing off to Human UAT.",
    skillFilePath: path.join(SKILLS_ROOT, "design-audit", "SKILL.md"),
  },
  {
    id: "design-revise",
    title: "Layered UAT Rework & Revision",
    stage: "revise",
    description:
      "Handle UAT feedback and rework systematically by identifying the highest affected layer (Craft, Architect, or Discover), updating top-down, and re-running Audit + UAT.",
    skillFilePath: path.join(SKILLS_ROOT, "design-revise", "SKILL.md"),
  },
  {
    id: "design-distill",
    title: "Distill Into Design System & Commit",
    stage: "distill",
    description:
      "After Human UAT passes, promote reusable components, functional/perceptual patterns, and exemplars using the Rule of Two/Three, then finalize via murasaki_commit.",
    skillFilePath: path.join(SKILLS_ROOT, "design-distill", "SKILL.md"),
  },
  {
    id: "design-extract",
    title: "Extract From Existing Codebase",
    stage: "standalone",
    description:
      "Scan a local Production Repo to extract DTCG tokens, perceptual patterns, pure-UI components, and exemplars into a clean Murasaki DesignSystem.",
    skillFilePath: path.join(SKILLS_ROOT, "design-extract", "SKILL.md"),
  },
  {
    id: "design-deck",
    title: "Slide Decks & Visual Posters",
    stage: "standalone",
    description:
      "Design multi-slide 16:9 presentations and 3:4 campaign poster series arranged on the Murasaki Canvas with borderless Present Mode playback.",
    skillFilePath: path.join(SKILLS_ROOT, "design-deck", "SKILL.md"),
  },
  {
    id: "design-handoff",
    title: "Production Repo Handoff",
    stage: "standalone",
    description:
      "Guide production coding agents via Murasaki MCP and exported HANDOFF.json to wire approved pure-UI screens to real APIs and state stores.",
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
