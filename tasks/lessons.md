# Lessons Learned

## 2026-02-23: Multi-file renames require upfront inventory

**Context:** Renamed pricing tiers from Starter/Growth to Essentials/Professional across the codebase.

**Mistake:** Edited the obvious files (pricing page, EN/NL translations, backend DTO) first, then discovered FR/DE translations and the onboarding page in a post-hoc sweep. Should have done a codebase-wide grep for all references _before_ starting edits.

**Rule:** For any rename or multi-file refactor, always run a full codebase search first and build the complete file list before touching anything. Use a `tasks/todo.md` checklist for 4+ files.

---

## 2026-02-23: Pricing change pushed without a build

**Context:** Committed pricing and logo changes without running `pnpm build`. It compiled by luck.

**Rule:** CI typechecks and builds every PR, and the pre-push hook typechecks changed api/web files. Get changes to `main` through a PR so those checks run.

---

## 2026-04-14: TypeScript accepting an API ≠ runtime support

**Context:** Built a new `[meetingId]/edit/page.tsx` route for the AGM feature. Used `use(params)` to unwrap the `Promise<{ meetingId: string }>` that Next.js 14+ passes to dynamic pages. Typecheck passed. Production build passed. Runtime: white page + "Application error: a client-side exception has occurred".

**Mistake:** `use()` is exported from React 18 but only functions correctly in React 19. The project runs Next.js 14 + React 18 — every sibling page uses `useParams()` from `next/navigation`. I chose the newer API without checking what neighbouring files do.

Review missed it: it checked business logic, security and spec compliance, not whether the APIs match the installed React and Next.js versions.

**Rule:**

1. When creating a new file in an established route tree, start by reading a sibling file in the same tree and match its import style + data-fetching + param-handling patterns. Don't freshly choose an API.
2. For any new route page, include `grep` for `useParams\|use(params\|params:` in the same tree and mirror the majority pattern.
3. When a risky PR adds a frontend route, its independent review checks that the new code uses the same framework APIs as sibling files. A passing typecheck and `next build` do not prove this: React runtime behaviour depends on the installed major version.
4. If the project has Playwright E2E tests, any new route should at minimum have a smoke test that renders the page. This would have caught it before merge.
