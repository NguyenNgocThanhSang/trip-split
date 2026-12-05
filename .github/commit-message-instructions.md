# Commit Message Instructions

Follow Conventional Commits matching this repository's git history.

## Format

`<type>(<scope>): <summary>`

- **Language**: English, imperative present tense (e.g. `add`, `fix`, `update`, `remove`, not `added`/`adds`).
- **Allowed types**: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `revert`.
- **Scope**: Always include a short lowercase scope describing the area changed (e.g. `friends`, `trips`, `expenses`, `payments`, `auth`, `ui`, `rules`, `ci`, `env`, `seed`). Omit scope only for repo-wide `revert` commits.
- **Subject line**:
  - Must be `<= 72` characters total.
  - Use lowercase right after `: `.
  - Do not end with a trailing period.
  - Summarize *what* changed and *why* in one concise phrase — do not mention component/file names unless needed for clarity.
- **Body** (optional):
  - For small, self-explanatory changes, a single subject line is enough.
  - For multi-part changes or non-obvious context/constraints, add a concise body separated by one blank line (wrap lines around 72 characters).
  - Use either a short paragraph explaining *why* or 2–4 brief bullet points summarizing key behavioral changes — avoid redundant file-by-file lists that just restate the diff.

## Examples

- `fix(ui): keep search input height at 44px on mobile`
- `test(search): add unit tests for diacritic-insensitive friend filtering`
- `chore(ci): add PR checks, prod build env guard and deploy docs`
- Multi-line example:
  ```text
  feat(friends): add search input to friend directory and trip member picker

  - Support Vietnamese diacritic-insensitive matching on name, bank, and account number
  - Preserve previously selected trip members and tick order while filtering
  - Prevent Enter key in search input from submitting the trip form
  ```
