# PLAN.md — Phase F: Final Hardening & Cross-Platform CI

> Maintained by the Main Agent during **Step 1 (Plan)** per `AGENTS.md`. (`Step 2 Design` and `Step 4 Browser Screenshots/CWV` are marked `N/A (non-UI)` per Non-UI Task Rules. Root `PLAN.md` will be restored to the clean blank template in Step 6 before merge.)

## 1. Goal & Scope
- **Task**: Resolve the remaining 6 concrete review items: fix `.github/PULL_REQUEST_TEMPLATE.md` link & `CUSTOMIZING.md` job-name typo, add `--target=existing` + ancestor symlink-walk + remove dead ternary in `scripts/sync-tools.mjs`, add root `npm run lint` (`scripts/lint.mjs`), add duplicate `skills`/`tools` + `PLAN.md` link checks + `stripOptionalLinkTitle` fix in `scripts/validate-agents.mjs`, and enable `[ubuntu-latest, windows-latest]` CI matrix.
- **User Value**: Makes `npm run sync:check` work out-of-the-box for teams using any subset of tools, closes the final intermediate-symlink edge case, enforces root syntax linting and duplicate frontmatter checks, and verifies Windows compatibility automatically on every PR.
- **Out of Scope**:
  - Adding `references/` to the 4 intentionally concise skills (`impeccable`, `incremental-implementation`, `tdd`, `ci-cd-and-automation`).
  - Modifying `demo-app/` UI or pushing to `origin` without user confirmation.

## 2. Acceptance Criteria
- [x] **Design**: `N/A (non-UI)` — CLI tooling, validator/sync logic, docs, and CI matrix only.
- [ ] **Build (`web-dev`, TDD)**:
  - `.github/PULL_REQUEST_TEMPLATE.md` uses `` `PLAN.md` `` (no broken `../PLAN.md` in GitHub PR descriptions); `CUSTOMIZING.md` references `demo-app-gates`.
  - `scripts/sync-tools.mjs`: supports `--target=existing` (auto-detects existing mirrored target dirs; passes cleanly with `inSync: true` when none exist), walks all ancestor segments in `assertNoSymlinkAncestors` before `mkdirSync`/`writeFileSync`, and removes dead ternary in `renderCodexToml`.
  - Root `package.json`: adds zero-dep `"lint": "node scripts/lint.mjs"` (checking all `scripts/*.mjs` via `node --check`) and updates `"sync:check"` to `"node scripts/sync-tools.mjs --target=existing --check"`.
  - `scripts/validate-agents.mjs`: flags duplicate `skills`/`tools`, validates relative links in `PLAN.md` (when present), and fixes `stripOptionalLinkTitle` for filenames containing apostrophes with single-quoted titles.
- [ ] **Verify (`tester`, Non-UI)**:
  - `npm run lint`, `npm run validate`, `npm test`, `npm run sync:check`, `npm run sync:dry-run`, `npm run template:init:dry-run`, and `demo:*` checks all pass (`0` failures).
- [ ] **Secure (`security-auditor` + Post-Audit Git Check)**:
  - Read-only audit verifies intermediate-symlink guard (`assertNoSymlinkAncestors`) and `scripts/lint.mjs` safety (`0` Critical/High/Medium findings) + post-audit `git status --porcelain` clean.
- [ ] **Ship (`devops`)**:
  - `.github/workflows/ci.yml` adds `strategy.matrix.os: [ubuntu-latest, windows-latest]` (running `npm run lint`, `npm run validate`, `npm test`, `npm run sync:check`, `npm run sync:dry-run`, `npm run template:init:dry-run`), `README.md` updated, and root `PLAN.md` restored to the blank template.

## 3. Edge Cases & Risks
- GitHub Actions `windows-latest` shell steps using bash syntax (`set -euo pipefail`, `$GITHUB_OUTPUT`) must specify `shell: bash` explicitly (already set on secret check & demo check — verify every multi-line script works cleanly on both Ubuntu and Windows!).
- `sync-tools.mjs --target=existing` must still reject any existing symlinked `.<target>` directory before inspecting it.
- `stripOptionalLinkTitle` must not strip an apostrophe inside a filename when there is no matching quoted title.

## 4. Step-by-Step Pipeline Tracker

| # | Stage | Owner | Task Details | Status | Proof |
| :--- | :--- | :--- | :--- | :---: | :--- |
| 1 | Plan | Main Agent | Create `feat/phase-f-hardening-cross-platform-ci` & write `PLAN.md` (Dependabot PRs #1 & #2 verified already closed) | [x] | `PLAN.md` |
| 2 | Design | `web-dev` | Non-UI hardening & CI matrix | [x] | `N/A (non-UI)` |
| 3 | Build | `web-dev` | 3 TDD slices: docs fixes, `sync-tools`/`lint.mjs`/`package.json`, `validate-agents` | [ ] | Pending |
| 4 | Verify | `tester` | Run all root & `demo-app` automated checks (`N/A (non-UI)` browser) | [ ] | Pending |
| 5 | Secure | `security-auditor` | Read-only security audit + Main Agent `git status --porcelain` check | [ ] | Pending |
| 6 | Ship | `devops` | Enable `[ubuntu-latest, windows-latest]` CI matrix, update `README.md`, reset `PLAN.md` | [ ] | Pending |

## 5. Circuit Breaker State
- `web-dev` failures: `0 / 2`
- `tester` failures: `0 / 2`
- `security-auditor` failures: `0 / 2`
- `devops` failures: `0 / 2`
