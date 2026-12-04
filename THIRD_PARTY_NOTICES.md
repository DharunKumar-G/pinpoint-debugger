# Third-party notices

Every source Pinpoint uses, vendors or ports, with its license. Decisions behind each row are in `research/registry.yaml`.

| Source | License | Used in | How (use/vendor/port) |
| --- | --- | --- | --- |
| [The Debugging Book](https://github.com/uds-se/debuggingbook), `DeltaDebugger.ddmin`, `DeltaDebugger.dd` and `ChangeDebugger`, debuggingbook 1.3.2 | MIT | `packages/shrink` (`src/ddmin.ts`, `src/isolate.ts`, `src/bisect-edits.ts`) | port |
| [Playwright](https://playwright.dev) 1.65.2 (`playwright`, `@playwright/test`) | Apache-2.0 | `packages/replay` (UI runner), `packages/report` (exported tests), `packages/cli` | use (npm, unmodified) |
| [source-map](https://github.com/mozilla/source-map) 0.8.0 | BSD-3-Clause | `packages/recorder` (`src/coverage.ts`, reads inline source maps) | use (npm, unmodified) |
| [recheck](https://github.com/makenowjust-labs/recheck) 4.6.2 (with its platform packages `recheck-<os>-<arch>` and `recheck-jar`) | MIT | `packages/guards` (`src/regex/analyze.ts`) | use (npm, unmodified) |
| [TypeScript](https://github.com/microsoft/TypeScript) 6.0.3 as `typescript-api` | Apache-2.0 | `packages/localize` (`src/functions.ts`), `packages/guards` (`src/ts-api.ts`) | use (npm, unmodified) |
| [Anthropic TypeScript SDK](https://github.com/anthropics/anthropic-sdk-typescript) 1.14.0 (`@anthropic-ai/sdk`) | Apache-2.0 | `packages/llm` (`src/providers/anthropic.ts`) | use (npm, unmodified) |
| [OpenAI Node SDK](https://github.com/openai/openai-node) 7.65.0 (`openai`) | Apache-2.0 | `packages/llm` (`src/providers/openai.ts`) | use (npm, unmodified) |
| [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) 1.32.2 (`@modelcontextprotocol/sdk`) | MIT | `packages/mcp` (`src/server.ts`) | use (npm, unmodified) |
| [Schemathesis](https://github.com/schemathesis/schemathesis) 4.34.4 (Python CLI, not bundled) | MIT | `packages/explore` (`src/schemathesis.ts`) | subprocess (pinned CLI) |
| [slopcheck](https://pypi.org/project/slopcheck/) 0.6.1, `slopcheck/detect.py` | MIT | `packages/guards` (`src/packages/heuristics.ts`) | port |
| [npm-high-impact](https://github.com/wooorm/npm-high-impact) 1.13.0, `lib/top-download.js` (the first 1000 names) | MIT | `packages/guards` (`data/popular-npm.json`) | data |
| [secretlint](https://github.com/secretlint/secretlint) 14.1.0 (`@secretlint/core` with its built-in recommended rules, `@secretlint/types`) | MIT | `packages/guards` (`src/secrets.ts`) | use (npm, unmodified) |

## Notices

### The Debugging Book (debuggingbook 1.3.2)

Source: <https://github.com/uds-se/debuggingbook>. Its code is under the MIT License, reproduced below (the book's text is under CC BY-NC-SA 4.0, and none of it is used). Ported: `DeltaDebugger.ddmin`, to `packages/shrink/src/ddmin.ts`, and `DeltaDebugger.dd` (mode `'+-'`, isolation), to `packages/shrink/src/isolate.ts`.

```text
MIT License

Copyright (c) 2018-2021 CISPA, authors, and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### slopcheck (0.6.1)

Source: <https://pypi.org/project/slopcheck/>. Ported: the naming prefixes and suffixes, the naming-pattern check, Levenshtein distance and the near-name search from `slopcheck/detect.py`, to `packages/guards/src/packages/heuristics.ts`.

```text
MIT License

Copyright (c) 2026 ToxSec

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### npm-high-impact (1.13.0)

Source: <https://github.com/wooorm/npm-high-impact>. Used: the first 1000 names of `lib/top-download.js`, in `packages/guards/data/popular-npm.json`.

```text
(The MIT License)

Copyright (c) Titus Wormer <tituswormer@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
'Software'), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED 'AS IS', WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## VS Code release tooling

The editor build uses Microsoft's MIT-licensed @vscode/vsce 4.1.1 as a development dependency. The VSIX includes Zod via the case schema. Packaging appends Zod's installed MIT license to the notices inside the archive.
