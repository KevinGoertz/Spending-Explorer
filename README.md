# Spending Explorer

**Spending Explorer** is a private, local-first desktop and web application for extracting multi-year credit card and bank statements, mapping messy merchant descriptions to clean categories, and analyzing long-term spending trends. All parsing, categorization, and reporting run **100% locally on your computer**—your statements and transaction history are never uploaded to external servers.

---

## What Is This App For & Why Use It?

Most personal finance trackers require linking live bank credentials to cloud servers, cap historical imports at 12–24 months, or hide long-term category shifts behind rigid dashboards. **Spending Explorer** is built for people who want full ownership and multi-year clarity:

- **See 5–20+ years of spending in one place**: Combine historical PDFs, CSVs, and OFX exports across multiple cards and accounts to spot multi-year lifestyle trends, inflation effects, and annual totals.
- **100% private & offline-capable**: Your statement PDFs and raw transactions stay on your own disk. Even when using the optional AI mapping helper, you only export aggregated payee names and your category taxonomy—never account numbers or full statements.
- **Simple, transparent pattern mapping**: Replace fragile manual spreadsheets with concise substring/prefix/regex rules (`AMZN` -> `Shopping & Retail / General Merchandise`, `WESTJET` -> `Travel & Lodging / Airlines & Flights`) plus per-transaction overrides whenever a single purchase is an exception.
- **Accurate refund vs. payment handling**: Merchant returns and refunds stay included so they properly reduce category and annual spend, while credit card bill payments and bank transfers are automatically flagged and excluded (and can be toggled per transaction via an **Include** checkbox).
- **Portable CSV & JSON data**: Your categories, pattern rules, and categorized transactions live in standard CSV files you can inspect, back up, edit in Excel, or commit safely alongside anonymized workflows.

---

## Key Features

- **Spending Overview**:
  - Interactive **Annual Spending Bar Chart** comparing mapped vs. unmapped spend and YoY change across all loaded years.
  - **Spending by Category Stacked Bar Chart** with a **Yearly | Monthly** toggle, monthly range filters (`All Months`, `Last 24M`, `Last 12M`, focus year), and a clickable legend to include/exclude individual categories.
- **Year Breakdown**:
  - Top-level **Category Share Pie Chart** and KPIs for any focus year or month.
  - **Expandable Category -> Subcategory -> Individual Transactions Tree** with a dedicated per-card **Month** filter (defaulting to All Months), share percentages, distribution bars, and exact amounts.
  - Monthly spending bars, Spending by Account, and Top Merchants summaries.
- **Transactions & Category Mapping**:
  - Unified filterable, sortable, and groupable transaction table (`Group transactions` mode for mapping merchants in bulk).
  - **Include** checkbox per transaction (and per group) to manually include or exclude bill payments, bank transfers, or outliers, plus an `All | Included in spend | Excluded` filter.
  - Inline pattern rule creation vs. single-transaction overrides.
- **Python PDF Extractor (Optional Local CLI)**:
  - Generates a ready-to-run Python script (`analyze_statements.py`) to scan nested folders (including Windows shared network drives) of VISA, Mastercard, and American Express statement PDFs locally into `transactions.csv`.
- **AI Mapping Assistance Bundle**:
  - One-click export of `payees-by-spend.csv` (sorted highest dollar spend first), `payee-mappings.csv`, `categories.csv`, and `ai-mapping-instructions.md` so any external AI assistant can generate clean new rules for your unmapped merchants.
- **Import, Export & Local Folder Auto-Sync**:
  - Save/open portable workspace `.json` snapshots (`File -> New / Open Workspace / Save Workspace`), connect a local folder for automatic 3-CSV disk syncing, and generate standalone HTML, Markdown, or CSV spending reports.

---

## Getting Started (For End Users)

Once a release is published, follow these steps to download, install, and analyze your spending:

### 1. Download & Install
1. Open the **Releases** page on GitHub (right-hand sidebar -> **Releases**).
2. Under the latest release **Assets**, download the Windows installer:
   - **`Spending Explorer_x.x.x_x64-setup.exe`** (recommended standard installer), or
   - **`Spending Explorer_x.x.x_x64_en-US.msi`**
3. Double-click the downloaded installer to install and launch **Spending Explorer**.
   > *Windows SmartScreen note*: If Windows shows *"Windows protected your PC"* because community builds are unsigned, click **More info** -> **Run anyway**.

### 2. Load Your First Transactions
When you open the app for the first time, choose one of three paths:
- **Try the Sample Demo**: Click **Load Sample Demo Dataset** on the Overview screen to explore multi-year charts, mappings, and reports immediately with fictional data.
- **Import Statements Directly**: Go to **Import & Export** and drag-and-drop statement `.csv`, `.ofx`/`.qfx`, or `.pdf` files directly into the app.
- **Scan Large PDF Archives Locally (Recommended for 5+ Years of PDFs)**:
  1. Open the **Python PDF Extractor** tab and download the generated `analyze_statements.py` script.
  2. Run it on your computer against your statements folder (`python analyze_statements.py "C:\Path\To\Statements"`), which outputs a clean `transactions.csv`.
  3. Open **Import & Export** and upload `transactions.csv`.

### 3. Map Payees & Verify Inclusions
1. Open **Transactions** (or click **Map Merchants** on any Unknown card).
2. Turn on **Group transactions** to group identical unmapped merchants together, enter a short **Pattern** (e.g., `TRADER JOE`), pick a **Category / Subcategory**, and click **Apply**.
3. Review any flagged **Excluded (Payment / Transfer)** rows using the **Include** checkbox—merchant refunds remain checked and reduce spend, while card bill payments and bank transfers stay unchecked.
4. *(Optional)* Have hundreds of unmapped merchants? In **Import & Export**, click **Download AI Mapping Bundle**, give those 4 files to an AI assistant of your choice, and upload the returned `payee-mappings.csv` back into **Import & Export**.

### 4. Explore & Save Your Workspace
- Use **Spending Overview** to compare annual totals and yearly/monthly category trends.
- Click any year bar to open **Year Breakdown**, where you can expand categories and subcategories down to individual transactions or filter by month.
- Connect a folder in **Import & Export** for automatic CSV saving on disk, or use **File -> Save Workspace...** to save a single `.json` backup file anytime.

---

## Architecture & Three-CSV Workflow

Spending Explorer keeps your data clean and inspectable across three portable CSV files:

1. **`transactions.csv`** — Raw statement transactions (`Payee` verbatim from statements, `Date`, `Amount`, `Card`/`Account`, `IsPaymentOrCredit`, `Overridden`, and resolved `Category` / `Subcategory`).
2. **`categories.csv`** — User-editable `Category,Subcategory` taxonomy.
3. **`payee-mappings.csv`** — Single pattern-matching rule table (`Pattern`, `MatchType` [`contains`, `startsWith`, `exact`, `regex`], `Priority`, `Category`, `Subcategory`).

---

## Local Development & Building from Source

### Web Preview & Tests
```bash
npm install --legacy-peer-deps
npm run dev
```
Runs at `http://localhost:3000`.

Run unit & component tests (Vitest):
```bash
npm test
```

### Windows Desktop App (Tauri v2)
Prerequisites on Windows:
- Node.js 20+ (22 recommended)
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

### Future Platforms (macOS & Android)
Tauri v2 is pre-configured with `[lib] crate-type = ["staticlib", "cdylib", "rlib"]` and `#[cfg_attr(mobile, tauri::mobile_entry_point)]`:
- **macOS:** Run `npx @tauri-apps/cli@2 build` on macOS (or add `macos-latest` to `.github/workflows/release.yml`).
- **Android:** Run `npx @tauri-apps/cli@2 android init` and `npx @tauri-apps/cli@2 android build` with Android SDK/NDK installed.

---

## GitHub Release Automation & Public Feedback Repo

- **Releases**: Pushing a version tag (`git tag v0.1.0 && git push origin v0.1.0`) or manually triggering **Release Windows Installer** in GitHub Actions (`.github/workflows/release.yml`) builds `.exe` and `.msi` installers and attaches them to a draft GitHub Release.
- **Code Owner Reviews**: Pull requests run automated typecheck, test, and build validation (`.github/workflows/ci.yml`) and require Code Owner approval (`.github/CODEOWNERS`).
- **Public Feedback Hub (Optional)**: Copy `docs/github-feedback-repo/` into a dedicated public feedback repo (e.g., `spending-explorer-feedback`) and set `feedbackIssuesUrl` in `src/config/product.ts`.

---

## Contributing & Licensing

- **Contributions**: See [`CONTRIBUTING.md`](CONTRIBUTING.md) for development setup, privacy guidelines, PR review rules, and contributor terms.
- **License**: Licensed under the **PolyForm Noncommercial License 1.0.0** (see [`LICENSE`](LICENSE)). Anyone is free to download, run, modify, and contribute for personal and other noncommercial purposes, while all commercial uses require a separate commercial license from the copyright holder.

```text
Required Notice: Copyright (c) 2026 Spending Explorer
```
