#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

const sessions = new Map();

function sleepCancellable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });
}

async function sendTextChunk(client, sessionId, text) {
  await client.notify(acp.methods.client.session.update, {
    sessionId,
    update: {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    },
  });
}

acp
  .agent({ name: "murasaki-fake-agent" })
  .onRequest(acp.methods.agent.initialize, async () => ({
    protocolVersion: acp.PROTOCOL_VERSION,
    agentCapabilities: { loadSession: false },
  }))
  .onRequest(acp.methods.agent.session.new, async (ctx) => {
    const sessionId = `fake-sess-${randomUUID().slice(0, 8)}`;
    const configOptions = [
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: "fake-sol",
        options: [
          { value: "fake-sol", name: "Fake Sol" },
          { value: "fake-astra", name: "Fake Astra" },
        ],
      },
      {
        id: "reasoning_effort",
        name: "Reasoning",
        category: "thought_level",
        type: "select",
        currentValue: "medium",
        options: [
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
        ],
      },
    ];
    sessions.set(sessionId, {
      cwd: ctx.params.cwd,
      mcpServers: ctx.params.mcpServers ?? [],
      configOptions,
      abortController: null,
    });
    return { sessionId, configOptions };
  })
  .onRequest(acp.methods.agent.session.setConfigOption, async (ctx) => {
    const session = sessions.get(ctx.params.sessionId);
    if (!session) {
      throw new Error(`Unknown session ${ctx.params.sessionId}`);
    }
    session.configOptions = session.configOptions.map((opt) =>
      opt.id === ctx.params.configId ? { ...opt, currentValue: ctx.params.value } : opt,
    );
    return { configOptions: session.configOptions };
  })
  .onRequest(acp.methods.agent.session.prompt, async (ctx) => {
    const session = sessions.get(ctx.params.sessionId);
    if (!session) {
      throw new Error(`Unknown session ${ctx.params.sessionId}`);
    }

    session.abortController?.abort();
    const abortController = new AbortController();
    session.abortController = abortController;

    const blocks = Array.isArray(ctx.params.prompt) ? ctx.params.prompt : [];
    const promptText = blocks
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n");
    const resourceLinks = blocks.filter((b) => b.type === "resource_link");
    const mcpNames = session.mcpServers.map((m) => m.name).join(",") || "none";

    await sendTextChunk(
      ctx.client,
      ctx.params.sessionId,
      `[fake-agent] session=${ctx.params.sessionId} cwd=${session.cwd} mcp=${mcpNames} attachments=${resourceLinks.length}\n`,
    );

    if (promptText.includes("SLOW_CANCEL")) {
      try {
        await sendTextChunk(ctx.client, ctx.params.sessionId, "[fake-agent] working...");
        await sleepCancellable(5000, abortController.signal);
      } catch {
        return { stopReason: "cancelled" };
      }
    }

    if (promptText.includes("TRIGGER_PERMISSION")) {
      const toolCallId = `call_${randomUUID().slice(0, 6)}`;
      await ctx.client.notify(acp.methods.client.session.update, {
        sessionId: ctx.params.sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId,
          title: "Apply Murasaki draft edit",
          kind: "edit",
          status: "pending",
          rawInput: { target: "src/pages/HomePage.tsx" },
        },
      });

      const permission = await ctx.client.request(acp.methods.client.session.requestPermission, {
        sessionId: ctx.params.sessionId,
        toolCall: {
          toolCallId,
          title: "Apply Murasaki draft edit",
          kind: "edit",
          status: "pending",
        },
        options: [
          { optionId: "allow", name: "Allow edit", kind: "allow_once" },
          { optionId: "reject", name: "Reject edit", kind: "reject_once" },
        ],
      });

      if (permission.outcome.outcome === "cancelled" || permission.outcome.optionId === "reject") {
        await ctx.client.notify(acp.methods.client.session.update, {
          sessionId: ctx.params.sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId,
            status: "failed",
            rawOutput: { decision: permission.outcome },
          },
        });
        await sendTextChunk(ctx.client, ctx.params.sessionId, "[permission:rejected]");
        return { stopReason: "end_turn" };
      }

      await ctx.client.notify(acp.methods.client.session.update, {
        sessionId: ctx.params.sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "completed",
          rawOutput: { decision: "allowed" },
        },
      });
      await sendTextChunk(ctx.client, ctx.params.sessionId, "[permission:allowed]");
    }

    if (promptText.includes("TRIGGER_THOUGHT")) {
      await ctx.client.notify(acp.methods.client.session.update, {
        sessionId: ctx.params.sessionId,
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "Evaluating layout hierarchy..." },
        },
      });
    }

    if (promptText.includes("WRITE_DRAFT_FILE")) {
      const customMatch = promptText.match(/WRITE_DRAFT_FILE:([^\s]+)/);
      const targetPath = customMatch?.[1] ?? "src/pages/Req11Page.tsx";
      await ctx.client.request(acp.methods.client.fs.writeTextFile, {
        sessionId: ctx.params.sessionId,
        path: targetPath,
        content: [
          'import { Button } from "../components/Button";',
          "",
          "export function Req11Page() {",
          "  return (",
          '    <main data-murasaki-page="req11" style={{ padding: "var(--primitive-space-6)" }}>',
          '      <Button variant="primary">Generated Req 11 Action</Button>',
          "    </main>",
          "  );",
          "}",
          "",
        ].join("\n"),
      });
      await sendTextChunk(ctx.client, ctx.params.sessionId, `[fs:wrote:${targetPath}]`);
    }

    if (promptText.includes("WRITE_ESCAPE_FILE")) {
      try {
        await ctx.client.request(acp.methods.client.fs.writeTextFile, {
          sessionId: ctx.params.sessionId,
          path: "../../outside-escape.txt",
          content: "should fail",
        });
        await sendTextChunk(ctx.client, ctx.params.sessionId, "[fs:escape:UNEXPECTED_SUCCESS]");
      } catch {
        await sendTextChunk(ctx.client, ctx.params.sessionId, "[fs:escape:BLOCKED]");
      }
    }

    await sendTextChunk(ctx.client, ctx.params.sessionId, `\n[echo-context]\n${promptText}`);
    session.abortController = null;
    return { stopReason: "end_turn" };
  })
  .onNotification(acp.methods.agent.session.cancel, async (ctx) => {
    sessions.get(ctx.params.sessionId)?.abortController?.abort();
  })
  .connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
