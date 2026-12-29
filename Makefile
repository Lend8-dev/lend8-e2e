# SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
# SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
# SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
# SPDX-License-Identifier: Apache-2.0

# Makefile - lend8-e2e (Playwright suite). UI only through the browser and
# the BFF proxy; never direct SQL or direct backend calls.

SHELL := /bin/bash

.PHONY: help install lint guards test console pages contract accounts mortgages \
        criteria offers amendments sharing messaging app platform refusals \
        tenancy report clean

help: ## Show this help
	@echo "lend8-e2e (Playwright e2e)"
	@grep -E '^[a-z-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

install: ## Install dependencies and the Chromium browser
	@npm install
	@npx playwright install chromium

lint: ## Type check (tsc --noEmit)
	@npm run lint

guards: ## Integrity guards: no backdoor, every scenario explains itself
	@npm run guards

test: guards ## Run the whole suite
	@npm test

console: ## Run the console bootstrap and operator journeys
	@npm run test:console

pages: ## Run the SDUI page coverage walk
	@npm run test:pages

contract: ## Assert the page manifest matches the service-published definitions
	@npm run test:contract

accounts: ## Run the accounts operator journeys
	@npm run test:accounts

mortgages: ## Run the mortgage lifecycle journeys
	@npm run test:mortgages

criteria: ## Run the criteria and match journeys
	@npm run test:criteria

offers: ## Run the offer journeys
	@npm run test:offers

amendments: ## Run the amendment journeys
	@npm run test:amendments

sharing: ## Run the one-shot share journeys
	@npm run test:sharing

messaging: ## Run the deal chat journeys
	@npm run test:messaging

app: ## Run the product app journeys
	@npm run test:app

platform: ## Run the platform integration journeys
	@npm run test:platform

refusals: ## Run the refusal boundary journeys
	@npm run test:refusals

tenancy: ## Run the tenant boundary journeys
	@npm run test:tenancy

report: ## Open the last HTML report
	@npx playwright show-report

clean: ## Remove generated output
	@rm -rf playwright-report test-results distribution .tmp node_modules
