.DEFAULT_GOAL := help
.PHONY: help install dev test lint format build

help: ## Show this help
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST)

install: ## Install dependencies and git hooks
	pnpm install

dev: ## Start Postgres and the app
	docker compose up --wait db && pnpm dev

test: ## Run the tests
	pnpm test

lint: ## Lint
	pnpm lint

format: ## Format in place
	pnpm format

build: ## Build the image
	docker build -t tidy .
