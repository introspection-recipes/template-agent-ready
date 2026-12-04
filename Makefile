.DEFAULT_GOAL := help
.PHONY: help install run test lint format format-check check scan ci

REPO ?= .
OUT ?= outputs/agent-ready

help: ## Show this help
	@grep -hE '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "} {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

install: ## Install the dev tools and the git hooks
	pnpm install
	git config core.hooksPath .githooks

run: ## Run the agent locally on REPO (needs the introspection CLI and Pi)
	introspection local --work-dir $(CURDIR) -- "Check $(abspath $(REPO)) for agent-readiness"

scan: ## Run only the rule scanner on REPO, writing OUT/scan.json and OUT/SCORECARD.md
	node skills/ar-scan/scan.mjs $(REPO) --out $(OUT)

test: ## Run the scripts' and extensions' tests
	pnpm test

lint: ## Lint the scripts
	pnpm lint

format: ## Format in place
	pnpm format

format-check: ## Check formatting
	pnpm format:check

check: ## Validate the Recipe package (needs the introspection CLI)
	npx -y -p @introspection-ai/cli introspection check

ci: lint format-check test ## Everything CI runs except the Recipe check
