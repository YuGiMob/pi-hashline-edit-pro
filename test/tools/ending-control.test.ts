import { describe, expect, it } from "vitest";
import { readFile } from "fs/promises";
import { anchorFor, assistantMessage, getText, setupIntegrationTest, toolCall, withTempFile } from "../support/fixtures";

describe("line endings via embedded breaks", () => {
  it("adds a missing final newline when the last line is replaced with a trailing break", async () => {
    await withTempFile("sample.txt", "alpha\nbeta", async ({ cwd, path }) => {
      const { ctx, readTool, editTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      const result = await editTool.execute(
        "e1",
        { remove_from: beta, remove_to: beta, text: ["beta\n"] },
        undefined,
        undefined,
        ctx,
      );
      expect(result.content[0].text).toContain("Successfully replaced");
      expect(await readFile(path, "utf-8")).toBe("alpha\nbeta\n");
    });
  });

  it("keeps the file's CRLF ending when text uses LF", async () => {
    await withTempFile("sample.txt", "alpha\r\nbeta\r\ngamma\r\n", async ({ cwd, path }) => {
      const { ctx, readTool, editTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      const result = await editTool.execute(
        "e1",
        { remove_from: beta, remove_to: beta, text: ["BETA\n"] },
        undefined,
        undefined,
        ctx,
      );
      expect(result.content[0].text).toContain("Successfully replaced");
      expect(await readFile(path, "utf-8")).toBe("alpha\r\nBETA\r\ngamma\r\n");
    });
  });

  it("keeps the file's LF ending when text uses CRLF", async () => {
    await withTempFile("sample.txt", "alpha\nbeta\ngamma\n", async ({ cwd, path }) => {
      const { ctx, readTool, editTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      await editTool.execute(
        "e1",
        { remove_from: beta, remove_to: beta, text: ["BETA\r\n"] },
        undefined,
        undefined,
        ctx,
      );
      expect(await readFile(path, "utf-8")).toBe("alpha\nBETA\ngamma\n");
    });
  });

  it("inserts a block ending with a break without a blank line", async () => {
    await withTempFile("sample.txt", "one\ntwo\n", async ({ cwd, path }) => {
      const { ctx, readTool, getTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const one = anchorFor(text, "one");
      await getTool("insert").execute(
        "i1",
        { anchor: one, direction: "after", text: ["x", "y\n"] },
        undefined,
        undefined,
        ctx,
      );
      expect(await readFile(path, "utf-8")).toBe("one\nx\ny\ntwo\n");
    });
  });

  it("adds the final newline when inserting at end of file", async () => {
    await withTempFile("sample.txt", "one\ntwo", async ({ cwd, path }) => {
      const { ctx, readTool, getTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const two = anchorFor(text, "two");
      await getTool("insert").execute(
        "i1",
        { anchor: two, direction: "after", text: ["x\n"] },
        undefined,
        undefined,
        ctx,
      );
      expect(await readFile(path, "utf-8")).toBe("one\ntwo\nx\n");
    });
  });

  it("reports no changes when the requested ending already matches", async () => {
    await withTempFile("sample.txt", "alpha\nbeta\n", async ({ cwd, path }) => {
      const { ctx, readTool, editTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      const result = await editTool.execute(
        "e1",
        { remove_from: beta, remove_to: beta, text: ["beta\n"] },
        undefined,
        undefined,
        ctx,
      );
      expect(getText(result)).toContain("No changes made");
      expect(await readFile(path, "utf-8")).toBe("alpha\nbeta\n");
    });
  });

  it("undo restores the original line endings", async () => {
    await withTempFile("sample.txt", "alpha\r\nbeta\r\n", async ({ cwd, path }) => {
      const { ctx, readTool, getTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      await getTool("replace").execute(
        "e1",
        { remove_from: beta, remove_to: beta, text: ["BETA\n"] },
        undefined,
        undefined,
        ctx,
      );
      expect(await readFile(path, "utf-8")).toBe("alpha\r\nBETA\r\n");
      const undone = await getTool("undo_last_change").execute("u1", { path: "sample.txt" }, undefined, undefined, ctx);
      expect(undone.isError).toBeFalsy();
      expect(await readFile(path, "utf-8")).toBe("alpha\r\nbeta\r\n");
    });
  });

  it("applies two multi-line replacements as one batch with one undo", async () => {
    await withTempFile("sample.txt", "alpha\r\nbeta\r\ngamma\r\n", async ({ cwd, path }) => {
      const { ctx, readTool, getTool, handlers } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const alpha = anchorFor(text, "alpha");
      const beta = anchorFor(text, "beta");
      const firstArgs = { remove_from: alpha, remove_to: alpha, text: ["ALPHA\n"] };
      const secondArgs = { remove_from: beta, remove_to: beta, text: ["BETA\n"] };
      const message = assistantMessage([toolCall("b1", "replace", firstArgs), toolCall("b2", "replace", secondArgs)]);
      await handlers.get("message_end")!({ type: "message_end", message }, ctx);
      const first = await getTool("replace").execute("b1", firstArgs, undefined, undefined, ctx);
      expect(getText(first)).toBe("In batch 1 (queued)");
      const last = await getTool("replace").execute("b2", secondArgs, undefined, undefined, ctx);
      expect(last.details.metrics?.classification).toBe("applied");
      expect(await readFile(path, "utf-8")).toBe("ALPHA\r\nBETA\r\ngamma\r\n");
      await handlers.get("turn_end")!(
        { type: "turn_end", turnIndex: 0, message, toolResults: [{ toolCallId: "b1" }, { toolCallId: "b2" }] },
        ctx,
      );
      const undone = await getTool("undo_last_change").execute("u1", { path: "sample.txt" }, undefined, undefined, ctx);
      expect(undone.isError).toBeFalsy();
      expect(await readFile(path, "utf-8")).toBe("alpha\r\nbeta\r\ngamma\r\n");
    });
  });

  it("applies a mixed batch whose last member adds the final newline", async () => {
    await withTempFile("sample.txt", "one\ntwo", async ({ cwd, path }) => {
      const { ctx, readTool, getTool, handlers } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const one = anchorFor(text, "one");
      const two = anchorFor(text, "two");
      const firstArgs = { remove_from: one, remove_to: one, text: ["ONE"] };
      const secondArgs = { remove_from: two, remove_to: two, text: ["two\n"] };
      const message = assistantMessage([toolCall("m1", "replace", firstArgs), toolCall("m2", "replace", secondArgs)]);
      await handlers.get("message_end")!({ type: "message_end", message }, ctx);
      await getTool("replace").execute("m1", firstArgs, undefined, undefined, ctx);
      const last = await getTool("replace").execute("m2", secondArgs, undefined, undefined, ctx);
      expect(last.details.metrics?.classification).toBe("applied");
      expect(await readFile(path, "utf-8")).toBe("ONE\ntwo\n");
    });
  });
});

describe("line endings preserved by replace_match", () => {
  it("keeps the line's CRLF ending", async () => {
    await withTempFile("sample.txt", "alpha\r\nbeta\r\ngamma\r\n", async ({ cwd, path }) => {
      const { ctx, readTool, getTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      await getTool("replace_match").execute(
        "m1",
        { replace_from: beta, replace_to: beta, match: "beta", replacement: "BETA" },
        undefined,
        undefined,
        ctx,
      );
      expect(await readFile(path, "utf-8")).toBe("alpha\r\nBETA\r\ngamma\r\n");
    });
  });

  it("keeps CRLF endings when the range spans lines", async () => {
    await withTempFile("sample.txt", "alpha\r\nbeta\r\ngamma\r\ndelta\r\n", async ({ cwd, path }) => {
      const { ctx, readTool, getTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const alpha = anchorFor(text, "alpha");
      const gamma = anchorFor(text, "gamma");
      await getTool("replace_match").execute(
        "m1",
        { replace_from: alpha, replace_to: gamma, match: "beta", replacement: "BETA" },
        undefined,
        undefined,
        ctx,
      );
      expect(await readFile(path, "utf-8")).toBe("alpha\r\nBETA\r\ngamma\r\ndelta\r\n");
    });
  });

  it("drops a trailing line break from replacement and keeps the file's ending", async () => {
    await withTempFile("sample.txt", "alpha\r\nbeta\r\ngamma\r\n", async ({ cwd, path }) => {
      const { ctx, readTool, getTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      await getTool("replace_match").execute(
        "m1",
        { replace_from: beta, replace_to: beta, match: "beta\r\n", replacement: "BETA\r\n" },
        undefined,
        undefined,
        ctx,
      );
      expect(await readFile(path, "utf-8")).toBe("alpha\r\nBETA\r\ngamma\r\n");
    });
  });

  it("keeps CRLF endings for a replacement that spans lines", async () => {
    await withTempFile("sample.txt", "alpha\r\nbeta\r\ngamma\r\n", async ({ cwd, path }) => {
      const { ctx, readTool, getTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      const result = await getTool("replace_match").execute(
        "m1",
        { replace_from: beta, replace_to: beta, match: "beta", replacement: "BETA\r\nEXTRA" },
        undefined,
        undefined,
        ctx,
      );
      expect(getText(result)).toContain("Successfully replaced");
      expect(await readFile(path, "utf-8")).toBe("alpha\r\nBETA\r\nEXTRA\r\ngamma\r\n");
    });
  });

  it("keeps CRLF endings when replace_match runs inside a batch", async () => {
    await withTempFile("sample.txt", "alpha\r\nbeta\r\ngamma\r\ndelta\r\n", async ({ cwd, path }) => {
      const { ctx, readTool, getTool, handlers } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      const delta = anchorFor(text, "delta");
      const matchArgs = { replace_from: beta, replace_to: beta, match: "beta", replacement: "BETA" };
      const replaceArgs = { remove_from: delta, remove_to: delta, text: "DELTA" };
      const message = assistantMessage([toolCall("m1", "replace_match", matchArgs), toolCall("m2", "replace", replaceArgs)]);
      await handlers.get("message_end")!({ type: "message_end", message }, ctx);
      const first = await getTool("replace_match").execute("m1", matchArgs, undefined, undefined, ctx);
      expect(getText(first)).toBe("In batch 1 (queued)");
      const last = await getTool("replace").execute("m2", replaceArgs, undefined, undefined, ctx);
      expect(last.details.metrics?.classification).toBe("applied");
      expect(await readFile(path, "utf-8")).toBe("alpha\r\nBETA\r\ngamma\r\nDELTA\r\n");
    });
  });

describe("line endings inherited from the file", () => {
  it("writes a multi-line insert with the file's CRLF endings", async () => {
    await withTempFile("sample.txt", "alpha\r\nbeta\r\ngamma\r\n", async ({ cwd, path }) => {
      const { ctx, readTool, getTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      await getTool("insert").execute(
        "i1",
        { anchor: beta, direction: "after", text: "    first\n    second\n" },
        undefined,
        undefined,
        ctx,
      );
      expect(await readFile(path, "utf-8")).toBe("alpha\r\nbeta\r\n    first\r\n    second\r\ngamma\r\n");
    });
  });

  it("writes a multi-line replace with the file's CRLF endings", async () => {
    await withTempFile("sample.txt", "alpha\r\nbeta\r\ngamma\r\n", async ({ cwd, path }) => {
      const { ctx, readTool, editTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      await editTool.execute(
        "e1",
        { remove_from: beta, remove_to: beta, text: "    one\n    two" },
        undefined,
        undefined,
        ctx,
      );
      expect(await readFile(path, "utf-8")).toBe("alpha\r\n    one\r\n    two\r\ngamma\r\n");
    });
  });

  it("keeps LF endings in an LF file when the payload uses CRLF", async () => {
    await withTempFile("sample.txt", "alpha\nbeta\ngamma\n", async ({ cwd, path }) => {
      const { ctx, readTool, getTool } = setupIntegrationTest(cwd);
      const text = getText(await readTool.execute("r1", { path: "sample.txt" }, undefined, undefined, ctx));
      const beta = anchorFor(text, "beta");
      await getTool("insert").execute(
        "i1",
        { anchor: beta, direction: "before", text: "one\r\ntwo\r\n" },
        undefined,
        undefined,
        ctx,
      );
      expect(await readFile(path, "utf-8")).toBe("alpha\none\ntwo\nbeta\ngamma\n");
    });
  });
});
});
