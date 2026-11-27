# Claude SDK Copilot

Adds Claude Opus, Sonnet, and Haiku to the GitHub Copilot Chat model picker. This local fork can coexist with the original extension. Choose the account and model together in the picker: **the extension never switches accounts automatically**, even on rate limits or authentication errors.

## Add an account without editing JSON

1. Install VS Code 1.144.0 or newer, GitHub Copilot Chat, and the official Claude Code CLI. On Windows: `winget install Anthropic.ClaudeCode`.
2. Open **Claude SDK Copilot: Manage Accounts** from the Command Palette (or the provider action in **Manage Models…**). Choose **Add Account…** and enter the label you want to see in Copilot. The extension creates the ID for you.
3. Choose **API Key (recommended)** and enter the key in the password prompt, or explicitly choose **Claude Subscription** and finish the official login in the terminal that opens.
4. In Copilot Chat, enable **Claude SDK Copilot** under **Manage Models…** and pick a model with your account label. To switch accounts, select another labeled model yourself.

Copilot cannot nest a selector, so each model appears once with the model default and once per reasoning effort (Low, Medium, High). Pick the entry that names the effort you want; the selected entry sets the effort for that chat.

The same menu lets you set or clear a key and sign in again. Menu-created profiles are stored independently in local VS Code extension storage. They do not sync across installations. Existing accounts in your User `settings.json` keep their IDs, credentials, and machine-scoped Settings Sync behavior (excluded by default). Don't put keys in `settings.json`.

If you edit accounts manually, account IDs must be unique, 1–32 lowercase letters, digits or hyphens, and cannot be `default`. On Windows, avoid reserved filenames such as `con` and `nul`. Invalid entries are skipped with a warning in the **Claude SDK Copilot** output channel.

## Account types and commands

| Account | How it authenticates |
| --- | --- |
| Named `apiKey` (recommended) | Reads only that account's key from VS Code SecretStorage. A missing key fails the request. Use **Set API Key** or **Clear API Key** to manage it. |
| Named `subscription` (opt-in) | Add an account with `"auth": "subscription"`, then run **Claude SDK Copilot: Sign In to Subscription** and select it. A terminal runs the official `claude auth login` for that account. The extension does not read tokens. |
| Implicit `default` | Keeps the original unprefixed model IDs and inherits the environment and Claude configuration. To use an API key here, set `ANTHROPIC_API_KEY` in the environment that starts VS Code. |

Account settings and key changes refresh the picker automatically. You can also run **Claude SDK Copilot: Refresh Models**. Named model IDs are `<account>/<model>`; their picker names include the account label.

The extension finds `claude` on PATH, then checks the WinGet links directory (Windows) and `~/.local/bin`. If needed, set `claudeSdkCopilot.claudeExecutablePath` to the absolute path of the official CLI. Set `claudeSdkCopilot.effort` to adjust reasoning effort; empty uses the model default.

## Security and privacy

- Account and executable settings are machine-scoped; a project's `.vscode/settings.json` cannot change either. The extension does not run in untrusted or virtual workspaces.
- Named accounts drop inherited `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, and `CLAUDE_CONFIG_DIR` (case-insensitively). Each uses its own `CLAUDE_CONFIG_DIR` under the extension's global storage. The extension never opens Claude credential files.
- Queries start in a dedicated directory outside the project. Built-in Claude tools and user/project settings sources are disabled; strict MCP configuration exposes only the current Copilot tools. Copilot runs those tools itself, preserving its Keep/Undo workflow.
- Chat messages go to Anthropic through the Claude Agent SDK. This extension collects no telemetry. This fork has no configured feedback destination.

## Local development

Run `bun test test`, `./node_modules/.bin/tsc -p ./ --noEmit`, and `bun build.mjs` to check the extension offline. Run `npm run package` to build a VSIX in `artifacts/vsix/`; this does not publish it.

## Credits

Based on `M1n-74316D65/vscode-claude-sdk` (MIT). See the `LICENSE` file for both copyright notices.
