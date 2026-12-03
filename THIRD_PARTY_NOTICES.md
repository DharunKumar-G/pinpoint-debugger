# Third-party notices

Every source Pinpoint uses, vendors or ports, with its license. Decisions behind each row are in `research/registry.yaml`.

| Source | License | Used in | How (use/vendor/port) |
| --- | --- | --- | --- |
| [The Debugging Book](https://github.com/uds-se/debuggingbook), `DeltaDebugger.ddmin` and `DeltaDebugger.dd`, debuggingbook 1.3.2 | MIT | `packages/shrink` (`src/ddmin.ts`, `src/isolate.ts`) | port |
| [Playwright](https://playwright.dev) 1.65.2 (`playwright`, `@playwright/test`) | Apache-2.0 | `packages/replay` (UI runner), `packages/report` (exported tests), `packages/cli` | use (npm, unmodified) |
| [source-map](https://github.com/mozilla/source-map) 0.8.0 | BSD-3-Clause | `packages/recorder` (`src/coverage.ts`, reads inline source maps) | use (npm, unmodified) |
| [recheck](https://github.com/makenowjust-labs/recheck) 4.6.2 (with its platform packages `recheck-<os>-<arch>` and `recheck-jar`) | MIT | `packages/guards` (`src/regex/analyze.ts`) | use (npm, unmodified) |
| [TypeScript](https://github.com/microsoft/TypeScript) 6.0.3 as `typescript-api` | Apache-2.0 | `packages/localize` (`src/functions.ts`), `packages/guards` (`src/ts-api.ts`) | use (npm, unmodified) |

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
