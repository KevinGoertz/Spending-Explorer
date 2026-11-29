# Spending Explorer

**Spending Explorer** is a private, local-first desktop and web application for extracting multi-year credit card statements, normalizing raw payees, categorizing transactions, and generating annual spending breakdowns. All financial parsing and categorization runs 100% locally on the user's machine.

## Architecture & Four-CSV Workflow

Spending Explorer organizes data cleanly across four portable CSV files:

1. **`transactions.csv`** — Raw statement transactions (`Payee` verbatim from statements) alongside resolved `NormalizedPayee`, `Category`, `Subcategory`, and source metadata.
2. **`categories.csv`** — User-editable `Category,Subcategory` taxonomy.
3. **`payee-aliases.csv`** — Stage 1 pattern rules (`contains`, `startsWith`, `exact`, `regex`) mapping raw statement `Payee` strings to clean `NormalizedPayee` names.
4. **`payee-mappings.csv`** — Stage 2 exact lookup mapping each `NormalizedPayee` to a `Category` and `Subcategory`.

## Local Development

### Web Preview
```bash
npm install
npm run dev
```

### Windows Desktop App (Tauri v2)
Prerequisites on Windows:
- Node.js 20+
- Rust (`rustup-init.exe`)
- Microsoft Edge WebView2 (pre-installed on Windows 10/11)

Run locally in desktop mode:
```bash
npx @tauri-apps/cli@2 dev
```

Build Windows `.exe` (NSIS) and `.msi` installers locally:
```bash
npx @tauri-apps/cli@2 build
```

## Future Platforms (macOS & Android)
Tauri v2 is already configured with `[lib] crate-type = ["staticlib", "cdylib", "rlib"]` and `#[cfg_attr(mobile, tauri::mobile_entry_point)]`:
- **macOS:** Run `npx @tauri-apps/cli@2 build` on macOS (or add `macos-latest` to `.github/workflows/release.yml`).
- **Android:** Run `npx @tauri-apps/cli@2 android init` and `npx @tauri-apps/cli@2 android build` with Android SDK/NDK installed.

## GitHub Release Automation & Public Feedback Repo

- **Private Code Repo:** Push this repository as a **private** GitHub repo. Tag a release (e.g. `git tag v0.1.0 && git push origin v0.1.0`) or run the **Release Windows Installer** workflow manually in GitHub Actions to generate a draft GitHub Release with `.msi` and `.exe` installers.
- **Public Feature Request Repo:** Copy the contents of `docs/github-feedback-repo/` into a separate **public** repository (e.g. `spending-explorer-feedback`) for issue tracking and feature requests, then set `feedbackIssuesUrl` in `src/config/product.ts`.
