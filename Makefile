.PHONY: check

check:
	pnpm check:dependencies
	node offline-engine/smoke.mjs
	pnpm lint
	pnpm lint:css
	pnpm typecheck
	pnpm test:unit
	pnpm build
