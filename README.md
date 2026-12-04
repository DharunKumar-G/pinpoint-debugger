# Pinpoint

Pinpoint turns a recorded app failure into a short reproduction, ranks the source lines involved, and tests proposed repairs against eight gates. The CLI also serves these debugging tools to an MCP client over stdio.

## ShopZero quickstart

Use Node.js 22.12 or newer, Git and pnpm 12.25.1. From a new working directory run these five commands.

```sh
git clone https://github.com/DharunKumar-G/pinpoint-debugger.git
cd pinpoint-debugger
pnpm install --frozen-lockfile
pnpm quickstart
pnpm pinpoint dashboard
```

The quickstart starts ShopZero, records a checkout failure, shrinks it to four requests and prints the highest-ranked line. It replays recorded model replies and tests their patches in temporary Git worktrees. Open the dashboard URL and select the printed case ID to inspect the evidence. The verified diff lives under that case’s `patches/` folder. Stop the dashboard with Ctrl+C.

## Install

Before publication, build and install the local distribution from the checkout.

```sh
pnpm build:release
npm pack ./packages/cli/dist
npm install -g ./pinpoint-debugger-0.1.1.tgz
pinpoint --help
```

The registry installation command is `npm i -g pinpoint-debugger` (0.1.0 is published; 0.1.1 adds project checks to the dashboard). HTTP workflows work with optional dependencies omitted. For browser replay, include Playwright and install its matching Chromium with `npx playwright@1.65.2 install chromium`.

## MCP setup

The CLI includes the MCP server and the dashboard. The VS Code extension uses the CLI to inspect the project open in the editor.

From the project being debugged, register the locally installed executable with Claude Code.

```sh
claude mcp add pinpoint -- pinpoint mcp
```

After publication, the equivalent registry-backed command is `claude mcp add pinpoint -- npx -y pinpoint-debugger mcp`.

For Cursor, save this in `.cursor/mcp.json`. [Cursor MCP documentation](https://cursor.com/docs/mcp)

```json
{"mcpServers":{"pinpoint":{"command":"pinpoint","args":["mcp"]}}}
```

For VS Code, use `.vscode/mcp.json`. [VS Code MCP configuration](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)

```json
{"servers":{"pinpoint":{"type":"stdio","command":"pinpoint","args":["mcp"]}}}
```

## Verification and release

### VS Code extension

Install the companion CLI as described above, then build and install the extension from the checkout.

```sh
pnpm build:vsix
code --install-extension ./dist/pinpoint.vsix
```

Restart VS Code, open the ShopZero checkout after running the quickstart, then choose **Pinpoint: Open Case**. Use **Pinpoint: Jump to Bug** to open the first suspect. CI also supplies the tested CLI tarball and VSIX in the `pinpoint-0.1.1` artifact. [Extension guide](packages/vscode/README.md)

### Dashboard demo

The captioned recording follows the real ShopZero case through its 65-request trace, four-request reproduction, ranked checkout line and verified repair. [Watch the dashboard demo](docs/media/pinpoint-shopzero.webm)

### Project checks

Run `pnpm check` for lint, type checking and unit tests. Run `pnpm bench` to regenerate the benchmark tables and charts using committed cassettes. After building, run `npm run test:release` to install and test the tarball in a temporary project. The release test uses the npm cache in offline mode, so prime it once by installing the tarball with npm before running the test.

The owner can publish the tested distribution from the repository root with `npm publish ./packages/cli/dist --access public`. The distribution manifest carries the runtime dependencies for the inlined workspace packages. [Benchmark results](bench/results/README.md) · [Study protocol](bench/e5/PROTOCOL.md)
