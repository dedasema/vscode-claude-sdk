import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as path from "node:path";

const manifestText = readFileSync(path.join(import.meta.dir, "..", "package.json"), "utf8");
const manifest = JSON.parse(manifestText);
const properties = manifest.contributes.configuration.properties as Record<string, { scope?: string }>;

describe("manifest identity", () => {
  test("uses the fork identity so it can coexist with upstream", () => {
    expect(manifest.publisher).toBe("dedasema");
    expect(manifest.name).toBe("claude-sdk-copilot");
    expect(manifest.version).toBe("0.2.0");
    expect(manifest.contributes.languageModelChatProviders[0].vendor).toBe("claude-sdk-copilot");
  });

  test("no upstream ids or feedback destination remain", () => {
    expect(manifestText).not.toContain("claudeAgentLm");
    expect(manifest.bugs).toBeUndefined();
  });
});

describe("manifest hardening", () => {
  test("executable path and accounts cannot be set by a workspace", () => {
    expect(properties["claudeSdkCopilot.claudeExecutablePath"].scope).toBe("machine");
    expect(properties["claudeSdkCopilot.accounts"].scope).toBe("machine");
  });

  test("untrusted and virtual workspaces are unsupported", () => {
    expect(manifest.capabilities).toEqual({ untrustedWorkspaces: { supported: false }, virtualWorkspaces: false });
  });

  test("every account command is contributed", () => {
    const commands = manifest.contributes.commands.map((c: { command: string }) => c.command);
    for (const id of ["setApiKey", "clearApiKey", "signIn", "refreshModels", "manage"]) {
      expect(commands).toContain(`claudeSdkCopilot.${id}`);
    }
  });
});

test("executable setting help describes the fallback locations", () => {
  const help = manifest.contributes.configuration.properties["claudeSdkCopilot.claudeExecutablePath"].markdownDescription;
  expect(help).toContain("PATH");
  expect(help).toContain("WinGet");
  expect(help).toContain("~/.local/bin");
  expect(help).not.toMatch(/required when .*PATH/i);
});
