# Contributing to Spending Explorer

Thank you for your interest in contributing to **Spending Explorer**! Because this application handles personal financial statements and runs 100% locally, code quality, security, and privacy are top priorities.

## Table of Contents
- [Privacy & Security First](#privacy--security-first)
- [Pull Request & Code Owner Review Policy](#pull-request--code-owner-review-policy)
- [Development Setup](#development-setup)
- [Verification Checklist](#verification-checklist)
- [Project Structure](#project-structure)
- [Contributor License & Future Commercial Rights](#contributor-license--future-commercial-rights)
- [Maintainer GitHub Branch Protection Setup](#maintainer-github-branch-protection-setup)

---

## Privacy & Security First

- **Never commit personal financial data**: Do not commit statement PDFs, bank/card CSV exports, `.ofx` files, `transactions.csv`, or `.json` workspace files containing real transactions or account numbers. (`.gitignore` already ignores `*.csv`, `data/`, `local-data/`, and `release/`.)
- **Keep everything 100% local**: Do not introduce analytics trackers, telemetry beacons, or silent network calls that upload user transactions or statements.
- **Anonymize samples**: Any test fixtures or bug-report examples must use fictional merchants and synthetic dollar amounts.

---

## Pull Request & Code Owner Review Policy

All changes to `main`—including small fixes and documentation updates—must follow this workflow:

1. **Fork or create a feature branch** from `main` (direct pushes to `main` are blocked):
   ```bash
   git checkout -b feat/your-change-name
   ```
2. **Keep changes focused**: Small, single-purpose pull requests are faster to review and easier to verify.
3. **Pass automated CI checks**: Every pull request targeting `main` automatically runs typechecking (`npm run lint`), unit tests (`npm test`), and a production build (`npm run build`) via `.github/workflows/ci.yml`.
4. **Add or update tests**: Most changes—especially parser logic, categorization rules, analytics calculations, and interactive UI flows—should include unit or component tests (`*.test.ts` / `*.test.tsx`).
5. **Code Owner Approval Required**: Per [`.github/CODEOWNERS`](.github/CODEOWNERS), **every pull request requires explicit review and approval from a designated Code Owner** before it can be merged.

---

## Development Setup

### Prerequisites
- **Node.js 20+** (Node 22 recommended) and **npm**
- **Rust** (`rustup`) — only needed if building or running the Tauri v2 desktop wrapper (`src-tauri/`)
- **Python 3.10+** — optional, only needed when testing the generated local PDF extractor CLI (`analyze_statements.py`)

### Run Web Development Server
```bash
npm install --legacy-peer-deps
npm run dev
```
The app runs at `http://localhost:3000`.

### Run Unit & Component Tests (Vitest)
Tests use **Vitest** and **React Testing Library** (`jsdom`) and live alongside source files as `*.test.ts` and `*.test.tsx`:
```bash
npm test         # Run the full test suite once
npm run test:watch  # Re-run tests automatically on file changes
```

### Run Windows Desktop App (Tauri v2)
```bash
npx @tauri-apps/cli@2 dev
```

---

## Verification Checklist

Before opening a pull request, run these commands locally and verify they pass with zero errors:

```bash
npm run lint    # TypeScript typecheck (tsc --noEmit)
npm test        # Vitest unit & component tests
npm run build   # Vite production bundle
```

If you modified Rust code in `src-tauri/`, also verify:
```bash
npx @tauri-apps/cli@2 build
```

When opening your PR, fill out [`.github/pull_request_template.md`](.github/pull_request_template.md).

---

## Project Structure

- `src/App.tsx` — Root workspace state, persistence (IndexedDB / localStorage / local folder sync), and view navigation
- `src/components/` — Feature views (`AnnualBarChart`, `CategoryTrendChart`, `YearBreakdownView`, `TransactionsView`, `MappingWorkbench`, `DataSyncView`, `ConfigEditor`, `PythonExtractorView`, `ReportView`)
- `src/utils/` — Statement parsers (CSV/PDF/OFX), single-pattern categorizer, Python CLI generator, local folder sync, and report exporters
- `src/types/finance.ts` — Core TypeScript interfaces
- `src-tauri/` — Tauri v2 desktop shell and Windows installer configuration
- `.github/` — `CODEOWNERS`, CI workflow (`ci.yml`), Windows release workflow (`release.yml`), and PR/issue templates

---

## Contributor License & Future Commercial Rights

Spending Explorer is published under the **PolyForm Noncommercial License 1.0.0** (see [`LICENSE`](LICENSE)) so users and contributors can freely run, modify, and submit improvements for noncommercial use, while the copyright holder preserves all rights to offer commercial licenses, paid editions, or paid services in the future.

By submitting a pull request or other contribution to this repository, you confirm that:
1. The contribution is your original work (or you have the legal right to submit it).
2. You grant the project copyright holder a **perpetual, worldwide, non-exclusive, royalty-free, irrevocable license** to use, copy, modify, distribute, sublicense, and re-license your contribution under both free/open and commercial terms as part of Spending Explorer.

---

## Maintainer GitHub Branch Protection Setup

To enforce Code Owner reviews on GitHub after pushing this repository:

1. Edit [`.github/CODEOWNERS`](.github/CODEOWNERS) and replace `@YOUR_GITHUB_USERNAME` with your real GitHub handle.
2. Open your repository on GitHub and go to **Settings -> Branches** (or **Settings -> Rules -> Rulesets**).
3. Add a rule for `main` and enable:
   - **Require a pull request before merging** (with at least `1` required approval)
   - **Require review from Code Owners**
   - **Require status checks to pass before merging** -> select `verify` (from `.github/workflows/ci.yml`)
   - **Do not allow bypassing the above settings** (optional, if you want strict enforcement even for yourself)
