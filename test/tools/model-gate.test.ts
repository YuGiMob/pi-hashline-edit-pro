import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import register from "../../index";
import { makePiStub, withTempDir } from "../support/fixtures";

const OPENAI = { provider: "openai", id: "gpt-5.1-codex", api: "openai-codex-responses", input: [] };
const ANTHROPIC = { provider: "anthropic", id: "claude-sonnet-4", api: "anthropic-messages", input: [] };

const ANCHOR_TOOLS = ["read", "replace", "replace_match", "insert", "copy", "move", "grep", "undo_last_change"];

async function writeConfig(dir: string, config: Record<string, unknown>): Promise<void> {
  const configDir = join(dir, ".config", "pi-hashline-edit-pro");
  await mkdir(configDir, { recursive: true });
  await writeFile(join(configDir, "config.json"), JSON.stringify(config), "utf-8");
}

function initGitRepo(dir: string): void {
  execFileSync("git", ["init", "-q"], { cwd: dir });
}

function sessionContext(cwd: string, model: unknown) {
  return {
    cwd,
    model,
    hasUI: false,
    ui: { notify: vi.fn() },
    sessionManager: {
      getBranch: () => [],
      getSessionFile: () => join(cwd, "session.jsonl"),
      getSessionId: () => "model-gate",
    },
  } as never;
}

function modelSelect(model: unknown, previousModel: unknown) {
  return { type: "model_select", model, previousModel, source: "set" };
}

describe("disableOnModels gate", () => {
  it("removes read for a matching model when readOnDisabledModels is remove", async () => {
    await withTempDir("model-gate-off-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"], readOnDisabledModels: "remove" });
      const { pi, handlers, getActive } = makePiStub([...ANCHOR_TOOLS, "edit"]);
      register(pi);
      await handlers.get("session_start")!({}, sessionContext(dir, OPENAI));
      expect(getActive()).toEqual(["grep"]);
    });
  });

  it("removes the outline tool while it is enabled and restores it when the gate lifts", async () => {
    await withTempDir("model-gate-outline-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"], outlineEnabled: true });
      const { pi, handlers, getActive } = makePiStub([...ANCHOR_TOOLS, "outline", "edit"]);
      register(pi);
      await handlers.get("session_start")!({}, sessionContext(dir, OPENAI));
      expect(getActive()).not.toContain("outline");
      expect(getActive()).toContain("read");
      await handlers.get("model_select")!(modelSelect(ANTHROPIC, OPENAI), sessionContext(dir, ANTHROPIC));
      expect(getActive()).toContain("outline");
      expect(getActive()).toContain("replace");
    });
  });

  it("keeps the vanilla read for a matching model by default", async () => {
    await withTempDir("model-gate-read-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"] });
      await writeFile(join(dir, "sample.txt"), "alpha\nbeta\n", "utf-8");
      const { pi, handlers, getActive, getTool } = makePiStub([...ANCHOR_TOOLS, "edit"]);
      register(pi);
      const ctx = sessionContext(dir, OPENAI);
      await handlers.get("session_start")!({}, ctx);
      expect(getActive()).toEqual(["read", "grep"]);
      expect(getTool("read").promptSnippet).toBe("Read file contents");
      const result = await getTool("read").execute("r1", { path: "sample.txt" }, undefined, undefined, ctx);
      const text = result.content[0]!.text as string;
      expect(text).toContain("alpha");
      expect(text).not.toMatch(/^[a-z]{5}│/m);
    });
  });

  it("does not activate read for the vanilla policy when read is inactive", async () => {
    await withTempDir("model-gate-read-inactive-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"] });
      const withoutRead = ANCHOR_TOOLS.filter((tool) => tool !== "read");
      const { pi, handlers, getActive } = makePiStub([...withoutRead, "edit"]);
      register(pi);
      const ctx = sessionContext(dir, OPENAI);
      await handlers.get("session_start")!({}, ctx);
      expect(getActive()).toEqual(["grep"]);
      pi.setActiveTools([...getActive(), "edit"]);
      await handlers.get("before_agent_start")!({}, ctx);
      expect(getActive()).toEqual(["grep"]);
    });
  });

  it("restores read when the gate stops even if read was inactive at session start", async () => {
    await withTempDir("model-gate-read-restore-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"] });
      const withoutRead = ANCHOR_TOOLS.filter((tool) => tool !== "read");
      const { pi, handlers, getActive } = makePiStub([...withoutRead, "edit"]);
      register(pi);
      const ctx = sessionContext(dir, OPENAI);
      await handlers.get("session_start")!({}, ctx);
      expect(getActive()).toEqual(["grep"]);
      await handlers.get("model_select")!(modelSelect(ANTHROPIC, OPENAI), ctx);
      expect(getActive()).toEqual([...ANCHOR_TOOLS]);
      pi.setActiveTools([...getActive(), "edit"]);
      await handlers.get("before_agent_start")!({}, sessionContext(dir, ANTHROPIC));
      expect(getActive()).toEqual([...ANCHOR_TOOLS]);
    });
  });

  it("restores edit tools after resuming a session saved while gated", async () => {
    await withTempDir("model-gate-resume-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"], outlineEnabled: true });
      const { pi, handlers, getActive } = makePiStub(["read", "grep"]);
      register(pi);
      await handlers.get("session_start")!({}, sessionContext(dir, OPENAI));
      expect(getActive()).toEqual(["read", "grep"]);
      await handlers.get("model_select")!(modelSelect(ANTHROPIC, OPENAI), sessionContext(dir, ANTHROPIC));
      expect([...getActive()].sort()).toEqual([...ANCHOR_TOOLS, "outline"].sort());
    });
  });

  it("swaps vanilla and anchored read as the gate lifts and returns", async () => {
    await withTempDir("model-gate-read-switch-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"], readOnDisabledModels: "vanilla" });
      await writeFile(join(dir, "sample.txt"), "alpha\nbeta\n", "utf-8");
      const { pi, handlers, getActive, getTool } = makePiStub([...ANCHOR_TOOLS, "edit"]);
      register(pi);
      const ctx = sessionContext(dir, ANTHROPIC);
      await handlers.get("session_start")!({}, ctx);
      await handlers.get("model_select")!(modelSelect(OPENAI, ANTHROPIC), ctx);
      expect(getActive()).toEqual(["read", "grep"]);
      expect(getTool("read").promptSnippet).toBe("Read file contents");
      const vanilla = await getTool("read").execute("r1", { path: "sample.txt" }, undefined, undefined, ctx);
      expect(vanilla.content[0]!.text as string).not.toMatch(/^[a-z]{5}│/m);
      await handlers.get("model_select")!(modelSelect(ANTHROPIC, OPENAI), ctx);
      expect(getActive()).toEqual([...ANCHOR_TOOLS]);
      expect(getTool("read").promptSnippet).toContain("anchor│content");
      const anchored = await getTool("read").execute("r2", { path: "sample.txt" }, undefined, undefined, ctx);
      expect(anchored.content[0]!.text as string).toMatch(/^[a-z]{5}│/m);
    });
  });

  it("registers pi's grep for a gated model when Anchor grep is off", async () => {
    await withTempDir("model-gate-grep-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: false, disableOnModels: ["openai/*"] });
      const { pi, handlers, getActive, getTool } = makePiStub([...ANCHOR_TOOLS, "edit"]);
      register(pi);
      await handlers.get("session_start")!({}, sessionContext(dir, OPENAI));
      expect(getActive()).toEqual(["read", "grep"]);
      expect(getTool("grep").promptSnippet).not.toContain("anchor│content");
    });
  });

  it("keeps the anchored surface for a non-matching model", async () => {
    await withTempDir("model-gate-on-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"] });
      const { pi, handlers, getActive } = makePiStub([...ANCHOR_TOOLS, "edit"]);
      register(pi);
      await handlers.get("session_start")!({}, sessionContext(dir, ANTHROPIC));
      expect(getActive()).toEqual([...ANCHOR_TOOLS]);
    });
  });

  it("switches the surface when the model changes mid-session", async () => {
    await withTempDir("model-gate-switch-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["*gpt*"] });
      const { pi, handlers, getActive } = makePiStub([...ANCHOR_TOOLS, "edit"]);
      register(pi);
      const ctx = sessionContext(dir, ANTHROPIC);
      await handlers.get("session_start")!({}, ctx);
      expect(getActive()).toEqual([...ANCHOR_TOOLS]);
      await handlers.get("model_select")!(modelSelect(OPENAI, ANTHROPIC), ctx);
      expect(getActive()).toEqual(["read", "grep"]);
      await handlers.get("model_select")!(modelSelect(ANTHROPIC, OPENAI), ctx);
      expect(getActive()).toEqual([...ANCHOR_TOOLS]);
    });
  });

  it("skips the auto-read-all injection for a matching model and injects after a switch", async () => {
    await withTempDir("model-gate-inject-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, autoReadAll: "full", disableOnModels: ["openai/*"] });
      initGitRepo(dir);
      await writeFile(join(dir, "sample.txt"), "alpha\nbeta\n", "utf-8");
      const { pi, handlers } = makePiStub([...ANCHOR_TOOLS, "edit"]);
      register(pi);
      const gated = sessionContext(dir, OPENAI);
      await handlers.get("session_start")!({}, gated);
      expect(await handlers.get("before_agent_start")!({}, gated)).toBeUndefined();
      const open = sessionContext(dir, ANTHROPIC);
      await handlers.get("model_select")!(modelSelect(ANTHROPIC, OPENAI), open);
      const injected = await handlers.get("before_agent_start")!({}, open) as { message?: { content?: string } } | undefined;
      expect(injected?.message?.content).toContain("=== sample.txt ===");
    });
  });

  it("skips auto-read after write for a matching model", async () => {
    await withTempDir("model-gate-write-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"] });
      await writeFile(join(dir, "written.txt"), "hello\n", "utf-8");
      const { pi, handlers } = makePiStub([...ANCHOR_TOOLS, "edit"]);
      register(pi);
      const gated = sessionContext(dir, OPENAI);
      await handlers.get("session_start")!({}, gated);
      const writeResult = await handlers.get("tool_result")!(
        { toolName: "write", isError: false, input: { path: "written.txt" }, content: [{ type: "text", text: "written" }] },
        gated,
      );
      expect(writeResult).toBeUndefined();
      const open = sessionContext(dir, ANTHROPIC);
      await handlers.get("session_start")!({}, open);
      const openResult = await handlers.get("tool_result")!(
        { toolName: "write", isError: false, input: { path: "written.txt" }, content: [{ type: "text", text: "written" }] },
        open,
      ) as { content?: Array<{ text?: string }> } | undefined;
      expect(openResult?.content?.[1]?.text).toContain("--- Auto-read (hashline anchors) ---");
    });
  });

  it("skips the post-edit diff for a matching model", async () => {
    await withTempDir("model-gate-diff-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"] });
      await writeFile(join(dir, "diff.txt"), "alpha\nbeta\n", "utf-8");
      const { pi, handlers } = makePiStub([...ANCHOR_TOOLS, "edit"]);
      register(pi);
      const gated = sessionContext(dir, OPENAI);
      await handlers.get("session_start")!({}, gated);
      const result = await handlers.get("tool_result")!(
        {
          toolName: "replace",
          isError: false,
          input: { remove_from: "aaaa", remove_to: "aaaa", text: "BETA" },
          details: { diff: " alpha\n-   │beta\n+xxxx│BETA", metrics: { classification: "applied" } },
          content: [{ type: "text", text: "Successfully replaced." }],
        },
        gated,
      );
      expect(result).toBeUndefined();
    });
  });

  it("lets a write echoing a served anchor pass for a matching model", async () => {
    await withTempDir("model-gate-hook-", async (dir) => {
      await writeConfig(dir, { autoRead: true, anchorGrepEnabled: true, disableOnModels: ["openai/*"] });
      await writeFile(join(dir, "echo.txt"), "hello\n", "utf-8");
      const { pi, handlers, getTool } = makePiStub([...ANCHOR_TOOLS, "edit"]);
      register(pi);
      const open = sessionContext(dir, ANTHROPIC);
      await handlers.get("session_start")!({}, open);
      const read = await getTool("read").execute("r1", { path: "echo.txt" }, undefined, undefined, open);
      const anchor = read.content[0]!.text.match(/([a-z]{5})│hello/)![1]!;
      const gated = sessionContext(dir, OPENAI);
      const gatedResult = await handlers.get("tool_call")!(
        { toolName: "write", input: { path: "echo.txt", content: `${anchor}│copied\n` } },
        gated,
      );
      expect(gatedResult).toBeUndefined();
      const openResult = await handlers.get("tool_call")!(
        { toolName: "write", input: { path: "echo.txt", content: `${anchor}│copied\n` } },
        open,
      );
      expect(openResult).toEqual(expect.objectContaining({ block: true }));
    });
  });
});
