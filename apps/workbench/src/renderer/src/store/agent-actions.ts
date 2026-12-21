import type { UserTurnIntent } from "../../../shared/ipc-types.js";
import type { AgentActionIntent, CanvasChoiceIntent, CanvasChoiceItem } from "./store-types";

const CHOICE_CARD_PREFIX = "<!-- murasaki:choice-card ";
const CHOICE_CARD_SUFFIX = " -->";

export interface BuiltAgentActionPayload {
  text: string;
  coreIntent?: UserTurnIntent;
}

export function buildChoiceCardPayload(items: CanvasChoiceItem[]): string {
  const lines = items.map(
    (item) =>
      `- ${item.groupTitle}：选择「${item.frameTitle} (${item.frameId})」${item.recommended ? " [推荐]" : ""}`,
  );
  return [
    `${CHOICE_CARD_PREFIX}${JSON.stringify({ items })}${CHOICE_CARD_SUFFIX}`,
    "我在画布上确认了以下设计方案选择：",
    ...lines,
    "",
    "请保留选中的方案作为主线继续推进，并清理或归档其余候选画板。",
  ].join("\n");
}

function buildCanvasChoiceText(intent: CanvasChoiceIntent): string {
  if (intent.text?.trim()) return intent.text.trim();
  return buildChoiceCardPayload(intent.items);
}

/**
 * Build the default prompt text and core UserTurnIntent for every unified agent action.
 * Core `UserTurnIntent` has no `canvas-choice` variant, so the structured choice card travels
 * in the prompt text while the other four intents pass through as structured core intents.
 */
export function buildAgentActionPayload(
  intent: AgentActionIntent,
  explicitText?: string,
): BuiltAgentActionPayload {
  if (intent.type === "canvas-choice") {
    return {
      text: explicitText?.trim() || buildCanvasChoiceText(intent),
    };
  }

  if (intent.type === "fix-issue") {
    const fallback = intent.errorSummary
      ? `请修复问题：${intent.errorSummary}`
      : intent.frameId
        ? `请修复画板「${intent.frameId}」中的问题并重新验证。`
        : "请修复页面体检发现的问题并重新验证。";
    return {
      text: explicitText?.trim() || fallback,
      coreIntent: intent,
    };
  }

  if (intent.type === "review-comments") {
    const fallback =
      intent.commentIds.length > 0
        ? `请处理以下 ${intent.commentIds.length} 条画布评论并更新对应界面。`
        : "请处理已勾选的画布评论并更新对应界面。";
    return {
      text: explicitText?.trim() || fallback,
      coreIntent: intent,
    };
  }

  if (intent.type === "commit-milestone") {
    const fallback = intent.suggestedTitle?.trim()
      ? `请整理本次改动并以「${intent.suggestedTitle.trim()}」为标题调用 murasaki_commit 发起定稿确认。`
      : "请整理本次改动并调用 murasaki_commit 发起定稿确认。";
    return {
      text: explicitText?.trim() || fallback,
      coreIntent: intent,
    };
  }

  if (intent.type === "publish-ds") {
    const bump = intent.bump ? `（${intent.bump}）` : "";
    return {
      text:
        explicitText?.trim() ||
        `请检查设计体系「${intent.dsId}」改动并调用 murasaki_ds_publish 发布新版本${bump}。`,
      coreIntent: intent,
    };
  }

  return {
    text: explicitText?.trim() || "",
    coreIntent: intent.type === "chat" ? undefined : intent,
  };
}
