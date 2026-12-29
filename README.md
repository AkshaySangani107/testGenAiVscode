# TestGenAI VS Code Extension

Autonomous AI-powered **NestJS & TypeScript** unit test generation, quality evaluation, and coverage expansion directly inside Visual Studio Code.

---

## Features

- **Right-Click Test Generation:** Right-click any `.ts` service file (excluding `*.spec.ts`) in the File Explorer or editor and choose **TestGenAI: Generate Unit Tests**.
- **Interactive Coverage Expander:** Run **TestGenAI: Expand Test Coverage (Close Gaps)** to synthesize test blocks for untested methods and error branches without rewriting existing mocks.
- **Coverage Gap Inspector:** Run **TestGenAI: Inspect Coverage Gaps** to view tested vs. untested methods in the Output panel.
- **VS Code Accounts Integration:** Sign in securely with **GitHub** or **Google** via browser device flow (**TestGenAI: Sign In** or the VS Code Accounts menu). Tokens are stored in VS Code `SecretStorage`.
- **Side-by-Side Diff Review:** Preview generated specs before accepting and writing to disk.

---

## Requirements

- **Node.js 18+** (with `npm`/`npx` available on your `PATH`). The extension automatically uses `@akshay_sangani/testgenai` via global install or `npx`.

---

## Quick Start

1. Open any NestJS / TypeScript project in VS Code.
2. Run **TestGenAI: Sign In** from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) or click **Sign In** when prompted on your first run.
3. Approve login in the browser using GitHub or Google.
4. Right-click a `.service.ts` file and select **TestGenAI: Generate Unit Tests**.

---

## Configuration Settings

Configure via **Settings (`Ctrl+,`) → Extensions → TestGenAI**:

| Setting | Default | Description |
|---|---|---|
| `testgenai.backendUrl` | `https://testgenai-backend-1439.onrender.com` | TestGenAI NestJS backend API URL |
| `testgenai.minCoverage` | `75` | Target minimum code coverage percentage |
| `testgenai.showDiffBeforeSaving` | `true` | Show side-by-side diff editor before writing spec |
| `testgenai.autoSaveAccepted` | `false` | Automatically overwrite `.spec.ts` when test suite passes |
