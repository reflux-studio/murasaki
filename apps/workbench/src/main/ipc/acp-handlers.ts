import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  type AgentAdapterSpec,
  buildAugmentedChildEnv,
  GenericAcpDriverSession,
  ProjectIdSchema,
} from "@murasaki/core";
import { listBundledSkills, readBundledSkill } from "@murasaki/skills";
import { ipcMain } from "electron";
import type { UtilityDeriveMetaResult } from "../../shared/ipc-types.js";
import { deriveHeuristicMeta, type IpcHandlerContext } from "./context.js";

const execFileAsync = promisify(execFile);

export function registerAcpIpcHandlers(ctx: IpcHandlerContext): void {
  const {
    homeDir,
    projectService,
    designSystemService,
    acpSessionManager,
    ensureLoopbackMcp,
    loadSettings,
    saveSettings,
  } = ctx;

  ipcMain.handle("murasaki:acp:discoverAdapters", () => acpSessionManager.discoverAdapters());
  ipcMain.handle("murasaki:acp:probeAdapters", (_e, options) =>
    acpSessionManager.probeAdapters(options),
  );
  ipcMain.handle("murasaki:acp:updateProviderOverride", async (_e, adapterId: string, patch) => {
    const prev = await loadSettings();
    const nextOverride = {
      ...(prev.providerOverrides[adapterId] ?? {}),
      ...patch,
    };
    if (patch.binaryPath !== undefined && !patch.binaryPath.trim()) {
      delete nextOverride.binaryPath;
    }
    const nextOverrides = {
      ...prev.providerOverrides,
      [adapterId]: nextOverride,
    };
    const nextList = acpSessionManager.updateProviderOverride(adapterId, nextOverride);
    const updatedAdapter = nextList.find((a) => a.id === adapterId);
    const defaultChanged =
      prev.defaultAdapterId === adapterId && nextOverride.enabled === false
        ? (nextList.find((a) => a.enabled && a.available)?.id ??
          nextList.find((a) => a.enabled)?.id ??
          prev.defaultAdapterId)
        : prev.defaultAdapterId;
    await saveSettings({
      providerOverrides: nextOverrides,
      defaultAdapterId: defaultChanged,
    });
    if (
      patch.enabled === true ||
      patch.binaryPath !== undefined ||
      patch.extraArgs !== undefined ||
      patch.env !== undefined
    ) {
      if (updatedAdapter?.enabled) {
        return acpSessionManager.probeAdapters({ force: true, adapterIds: [adapterId] });
      }
    }
    return nextList;
  });
  ipcMain.handle("murasaki:acp:registerAdapter", async (_e, spec: AgentAdapterSpec) => {
    acpSessionManager.registerAdapter(spec);
    const current = await loadSettings();
    const filtered = current.customAdapters.filter((a) => a.id !== spec.id);
    await saveSettings({ customAdapters: [...filtered, { ...spec, builtin: false }] });
    return acpSessionManager.probeAdapters({ force: true, adapterIds: [spec.id] });
  });
  ipcMain.handle("murasaki:acp:removeAdapter", async (_e, id: string) => {
    acpSessionManager.adapterRegistry.removeCustomAdapter(id);
    const current = await loadSettings();
    const nextAdapters = current.customAdapters.filter((a) => a.id !== id);
    const nextOverrides = { ...current.providerOverrides };
    delete nextOverrides[id];
    const discovered = acpSessionManager.discoverAdapters();
    await saveSettings({
      customAdapters: nextAdapters,
      providerOverrides: nextOverrides,
      ...(current.defaultAdapterId === id
        ? {
            defaultAdapterId:
              discovered.find((a) => a.enabled && a.available)?.id ?? discovered[0]?.id ?? "codex",
          }
        : {}),
    });
    return discovered;
  });
  ipcMain.handle("murasaki:acp:loadSession", (_e, projectId, draftId) =>
    acpSessionManager.loadPersistedSession(projectId, draftId),
  );
  ipcMain.handle("murasaki:acp:listThreads", (_e, projectId, draftId) =>
    acpSessionManager.listThreads(projectId, draftId),
  );
  ipcMain.handle("murasaki:acp:createThread", (_e, input) => acpSessionManager.createThread(input));
  ipcMain.handle("murasaki:acp:switchThread", (_e, input) => acpSessionManager.switchThread(input));
  ipcMain.handle("murasaki:acp:switchThreadDraft", (_e, input) =>
    acpSessionManager.switchThreadDraft(input),
  );
  ipcMain.handle("murasaki:acp:deleteThread", (_e, input) => acpSessionManager.deleteThread(input));
  ipcMain.handle("murasaki:acp:selectPreference", (_e, input) =>
    acpSessionManager.selectAdapterPreference(input),
  );
  ipcMain.handle("murasaki:acp:ensureSession", async (_e, input) => {
    await ensureLoopbackMcp().catch(() => undefined);
    return acpSessionManager.ensureSession(input);
  });
  ipcMain.handle("murasaki:acp:syncSkills", async (_e, input) => {
    await ensureLoopbackMcp().catch(() => undefined);
    return acpSessionManager.syncSkills(input);
  });
  ipcMain.handle("murasaki:acp:getSession", (_e, projectId, draftId) =>
    acpSessionManager.getSessionSnapshot(projectId, draftId),
  );
  ipcMain.handle("murasaki:acp:setConfigOption", (_e, projectId, draftId, configId, value) =>
    acpSessionManager.setConfigOption({ projectId, draftId, configId, value }),
  );
  ipcMain.handle("murasaki:acp:sendPrompt", (_e, userText, context) =>
    acpSessionManager.sendPrompt(userText, context),
  );
  ipcMain.handle("murasaki:acp:removeQueuedPrompt", (_e, projectId, draftId, queueId) =>
    acpSessionManager.removeQueuedPrompt(projectId, draftId, queueId),
  );
  ipcMain.handle("murasaki:acp:promoteQueuedPrompt", (_e, projectId, draftId, queueId) =>
    acpSessionManager.promoteQueuedPrompt(projectId, draftId, queueId),
  );
  ipcMain.handle("murasaki:acp:resolvePermission", (_e, projectId, draftId, requestId, decision) =>
    acpSessionManager.resolvePermission(projectId, draftId, requestId, decision),
  );
  ipcMain.handle("murasaki:acp:resolveQuestion", (_e, projectId, draftId, requestId, decision) =>
    acpSessionManager.resolveUserQuestion(projectId, draftId, requestId, decision),
  );
  ipcMain.handle("murasaki:acp:cancelTurn", (_e, projectId, draftId) =>
    acpSessionManager.cancelTurn(projectId, draftId),
  );
  ipcMain.handle("murasaki:acp:rollbackToMessage", (_e, projectId, draftId, messageId) =>
    acpSessionManager.rollbackToMessage({ projectId, draftId, messageId }),
  );
  ipcMain.handle("murasaki:acp:disposeSession", (_e, projectId, draftId) =>
    acpSessionManager.disposeSession(projectId, draftId),
  );

  // Skills channels
  ipcMain.handle("murasaki:skills:list", () => listBundledSkills());
  ipcMain.handle("murasaki:skills:read", (_e, id) => readBundledSkill(id));

  // Stateless utility metadata derivation
  ipcMain.handle(
    "murasaki:utility:deriveMeta",
    async (
      _e,
      input: {
        kind: "auto" | "project" | "design-system" | "draft";
        assetId?: string;
        prompt: string;
        hasSelectedDesignSystem?: boolean;
      },
    ): Promise<UtilityDeriveMetaResult> => {
      const detectKind = (promptText: string): "project" | "design-system" => {
        if (input.hasSelectedDesignSystem) return "project";
        if (input.kind === "project" || input.kind === "design-system") return input.kind;
        const looksLikeDs =
          /(设计体系|设计系统|组件库|规范体系|色板规范|design\s*system|component\s*library|token\s*system|style\s*guide)/i.test(
            promptText,
          ) &&
          !/(基于|使用|按照).{0,20}(设计体系|设计系统|组件库).{0,20}(做|建|画|设计|生成)/i.test(
            promptText,
          );
        return looksLikeDs ? "design-system" : "project";
      };

      const resolvedHeuristicKind = input.kind === "draft" ? "draft" : detectKind(input.prompt);

      const existingIds = new Set<string>();
      const [projList, dsList] = await Promise.all([
        projectService.list({ trashed: "all" }).catch(() => []),
        designSystemService.list({ trashed: "all" }).catch(() => []),
      ]);
      for (const item of projList) existingIds.add(item.id);
      for (const item of dsList) existingIds.add(item.id);

      const heuristic = deriveHeuristicMeta(resolvedHeuristicKind, input.prompt, existingIds);
      const heuristicKind: "project" | "design-system" =
        resolvedHeuristicKind === "design-system" ? "design-system" : "project";
      const settings = await loadSettings();
      if (!settings.utilityAdapterId) {
        return { ...heuristic, kind: heuristicKind, usedUtilityModel: false };
      }

      const adapter = acpSessionManager
        .discoverAdapters()
        .find((a) => a.id === settings.utilityAdapterId);
      if (!adapter?.enabled || !adapter.available || !adapter.command) {
        return { ...heuristic, kind: heuristicKind, usedUtilityModel: false };
      }

      const instruction =
        input.kind === "auto" && !input.hasSelectedDesignSystem
          ? [
              `Classify whether the user wants to create a Murasaki "design-system" (reusable tokens/component library/style guide) or a "project" (app/website/pages/slides/posters), and generate a concise display title (2-14 chars) and unique lowercase kebab-case slug (a-z0-9-, 2-32 chars).`,
              `Respond ONLY with valid JSON: {"kind":"project"|"design-system","title":"...","slug":"..."}`,
              `Prompt: ${input.prompt.slice(0, 400)}`,
            ].join("\n")
          : [
              `Generate a concise display title (2-14 chars) and a unique lowercase kebab-case slug (a-z0-9-, 2-32 chars) for a Murasaki ${resolvedHeuristicKind}.`,
              `Respond ONLY with valid JSON: {"title":"...","slug":"..."}`,
              `Prompt: ${input.prompt.slice(0, 400)}`,
            ].join("\n");

      try {
        let rawOutput = "";
        if (adapter.protocol === "claude-cli") {
          const args = ["-p", instruction, "--output-format", "text", "--no-session-persistence"];
          if (settings.utilityModel) args.push("--model", settings.utilityModel);
          const { stdout } = await execFileAsync(adapter.command, args, {
            timeout: 4500,
            env: buildAugmentedChildEnv(adapter.env),
          });
          rawOutput = stdout;
        } else if (adapter.protocol === "codex-app-server") {
          const args = ["exec", "--skip-git-repo-check"];
          if (settings.utilityModel) args.push("-m", settings.utilityModel);
          if (settings.utilityEffort) {
            args.push("-c", `model_reasoning_effort=${settings.utilityEffort}`);
          }
          args.push(instruction);
          const { stdout } = await execFileAsync(adapter.command, args, {
            timeout: 4500,
            env: buildAugmentedChildEnv(adapter.env),
          });
          rawOutput = stdout;
        } else if (adapter.protocol === "acp") {
          let acpSession: GenericAcpDriverSession | null = null;
          let acpTimer: ReturnType<typeof setTimeout> | null = null;
          try {
            const acpRun = (async () => {
              acpSession = await GenericAcpDriverSession.create({
                adapter,
                cwd: homeDir,
                env: buildAugmentedChildEnv(adapter.env),
                model: settings.utilityModel,
                effort: settings.utilityEffort,
              });
              if (settings.utilityModel) {
                await acpSession.setConfigOption("model", settings.utilityModel).catch(() => {});
              }
              if (settings.utilityEffort) {
                await acpSession
                  .setConfigOption("reasoning_effort", settings.utilityEffort)
                  .catch(() => {});
              }
              let collected = "";
              await acpSession.sendTurn(
                {
                  userText: instruction,
                  renderedText: instruction,
                  blocks: [{ type: "text", text: instruction }],
                  imagePaths: [],
                },
                {
                  onDelta: (d) => {
                    collected += d;
                  },
                  onToolCall: () => {},
                  onPermissionRequest: async () => ({ outcome: { outcome: "cancelled" } }),
                  onConfigOptions: () => {},
                  onNativeThreadId: () => {},
                },
              );
              return collected;
            })();
            const timeoutPromise = new Promise<string>((resolve) => {
              acpTimer = setTimeout(() => resolve(""), 4500);
            });
            rawOutput = await Promise.race([acpRun, timeoutPromise]);
          } finally {
            if (acpTimer !== null) clearTimeout(acpTimer);
            if (acpSession) {
              await (acpSession as GenericAcpDriverSession).dispose().catch(() => undefined);
            }
          }
        }
        if (rawOutput) {
          const match = rawOutput.match(/\{[\s\S]*?"title"[\s\S]*?"slug"[\s\S]*?\}/);
          if (match) {
            const parsed = JSON.parse(match[0]) as {
              kind?: string;
              title?: string;
              slug?: string;
            };
            const resolvedKind: "project" | "design-system" = input.hasSelectedDesignSystem
              ? "project"
              : parsed.kind === "design-system" || parsed.kind === "project"
                ? parsed.kind
                : heuristicKind;
            const cleanTitle =
              typeof parsed.title === "string" && parsed.title.trim()
                ? parsed.title.trim().slice(0, 28)
                : heuristic.title;
            const rawSlug =
              typeof parsed.slug === "string"
                ? parsed.slug
                    .toLowerCase()
                    .replace(/[^a-z0-9-]+/g, "-")
                    .replace(/^-+|-+$/g, "")
                    .slice(0, 40)
                : "";
            if (
              rawSlug &&
              !existingIds.has(rawSlug) &&
              ProjectIdSchema.safeParse(rawSlug).success
            ) {
              return {
                kind: resolvedKind,
                title: cleanTitle,
                slug: rawSlug,
                usedUtilityModel: true,
              };
            }
            return {
              kind: resolvedKind,
              title: cleanTitle,
              slug: heuristic.slug,
              usedUtilityModel: true,
            };
          }
        }
      } catch {
        // Fallback transparently to heuristic when optional utility model fails/times out
      }
      return { ...heuristic, kind: heuristicKind, usedUtilityModel: false };
    },
  );
}
