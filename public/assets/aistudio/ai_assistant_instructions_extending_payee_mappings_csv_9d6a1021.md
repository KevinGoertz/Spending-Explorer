# AI Assistant Instructions: Extending payee-mappings.csv

## Goal
Extend the user's `payee-mappings.csv` file so that unmapped credit card payees in `payees-by-spend.csv` are accurately categorized using the smallest reliable matching pattern and valid categories from `categories.csv`.

## Summary of Current Workspace
- Unique Payees: 5,107
- Unmapped Payees (Category = Unknown): 1,556 ($124,683.14 total spend)
- Existing Pattern Rules: 616

## Companion Files Provided
1. `payees-by-spend.csv` — All unique original payee strings **sorted strictly by `TotalSpend` descending** (highest dollar value first). Focus on rows where `Category` is `Unknown`, starting from the top of the file so you map the highest-impact spend first, while also using the already-mapped rows to verify that new patterns do not cause collisions.
2. `payee-mappings.csv` — Current pattern mapping rules with columns:
   `Pattern,MatchType,Priority,Category,Subcategory`
   (Optional informational columns like `MatchCount`, `TotalSpend`, `SamplePayees` may be omitted or left blank on new rows—see CSV formatting rules below.)
3. `categories.csv` — Complete list of valid `Category,Subcategory` pairs configured by the user.

## How Matching Works
- Each transaction's original `Payee` string is tested against rules in `payee-mappings.csv`.
- Rules are evaluated by **`Priority` ascending** (lower numbers run first; default `50`).
- At equal `Priority`, **longer `Pattern` values match before shorter ones**.
- If two rules have the exact same `Priority` and `Pattern` length, **CSV row order** breaks the tie (first matching row wins).
- `MatchType` supports:
  - `contains` *(default & recommended)* — case-insensitive substring match
  - `startsWith` — case-insensitive prefix match
  - `exact` — case-insensitive full string match
  - `regex` — case-insensitive regular expression

## Guidelines for Writing New Rules
1. **Use the smallest reliable pattern**: Strip store numbers, city/state suffixes, dates, and reference IDs so one concise pattern covers all locations/variants of a merchant.
   - Example: `WESTJET 883821542398020CALGARY AB` -> Pattern: `WESTJET`
   - Example: `TRADER JOES #142 SEATTLE WA` -> Pattern: `TRADER JOE`
   - Example: `AMZN MKTP US*2K8X91` -> Pattern: `AMZN`
2. **Never match on payment wrappers or processors**: Bank descriptors frequently prepend or append payment wrappers such as `(GOOGLE PAY)`, `(GOOGLE`, `PAYPAL *`, `SQ *`, `SP*`, `STRIPE`, or `APPLE PAY`.
   - Never create broad `contains` rules for generic processors (e.g., `GOOGLE`, `PAYPAL`, `SQ *`), as they will hijack unrelated restaurants, retailers, and service providers.
   - Strip the wrapper to target the underlying merchant name instead (e.g., `PAYPAL *STEAM GAMES` -> `STEAM GAMES`). For genuine Google or Apple charges, use specific patterns (e.g., `GOOGLE*GOOGLEPLAY`, `GOOGLE *Google Store`) or `startsWith`.
3. **Test every candidate pattern against *all* payees in `payees-by-spend.csv`**:
   - Before adding a rule, check every row in `payees-by-spend.csv` (both `Unknown` and already-categorized payees) that matches your candidate pattern.
   - Ensure the pattern does not accidentally match inside unrelated words or hijack previously mapped payees (for example, `UBER` matching `SQ *CAFE HUBERT`, or `RONA` matching `GIRONA`).
   - Prefer `startsWith` when a merchant name reliably appears at the beginning of the string, or `regex` with word boundaries (e.g., `\bUBER\b`) when a short word could appear inside other words.
   - Use a lower `Priority` number (e.g., `40`) for specific exceptions (such as `COSTCO GAS`) so they evaluate before broader rules (`COSTCO` at `50`).
4. **Match exact categories from `categories.csv`**: Always pick a `Category` and `Subcategory` pair that exists verbatim in `categories.csv`. Only suggest a new category/subcategory if none fit, and clearly note any additions for the user.
5. **Audit and preserve existing rules**:
   - Validate all existing rows in `payee-mappings.csv` against `categories.csv`. If any existing rule uses a stale or renamed `Category`/`Subcategory` pair, update it to the current valid pair in `categories.csv` and note the fix.
   - Otherwise, keep all existing rules intact unless refining a broken or overly broad pattern.
6. **Do not include `Unknown` rows**: Only include rules with an assigned `Category` and `Subcategory`. Leave genuinely ambiguous merchants (e.g., generic personal transfers or unidentifiable codes) unmapped in `payee-mappings.csv`.

## Expected Output
1. **Updated `payee-mappings.csv` file** (downloadable CSV block or attachment):
   - Use columns `Pattern,MatchType,Priority,Category,Subcategory` (or preserve the existing optional `MatchCount,TotalSpend,SamplePayees` header if present, ensuring every row has the exact same number of columns by adding trailing commas `,,,` to new rows if needed).
   - Ensure all fields containing commas are properly double-quoted.
2. **Brief Verification Summary** alongside the file:
   - Total newly mapped payees and total dollar spend covered.
   - Confirmation that **0 previously categorized payees** were unintentionally reclassified.
   - A short list of top high-spend `Unknown` payees intentionally left unmapped due to ambiguity (with suggested mappings if the user confirms them).

Once generated, the user can upload the updated `payee-mappings.csv` directly on the **Import & Export** page in Spending Explorer.