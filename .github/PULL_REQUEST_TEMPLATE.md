## Summary

<!-- What changed and why. One feature/fix per PR; keep it focused. -->

## Spec / Scope touched

<!-- Link the spec section(s) you read (`.claude/spec/…`) and list the areas touched
(web / server / shared / e2e / spec / docs). If behavior changed, say how the spec
was updated in this PR. -->

## Verification

- [ ] `pnpm check` passes locally (`format:check`, `lint`, `typecheck`, `test`, `build`)
- [ ] `pnpm e2e` run (required when UI flows, routes, or screens changed)
- [ ] No secrets, `.env` files, or untracked/generated files committed
- [ ] Branch rebased/merged on the latest `origin/main`; no merge conflicts
- [ ] Spec updated in this PR if specified behavior changed

## Notes for reviewers

<!-- Anything reviewers should look at first: risky areas, follow-ups, screenshots.
If manual merge is desired instead of auto-merge, add the `hold` or `no-auto-merge`
label and say so here. -->

Ready PRs to `main` are checked automatically (`pnpm check` + 2 AI reviewers under
`rezebalford`), squash-merged and redeployed unless labeled `hold` or `no-auto-merge`.
See `AGENTS.md`.
