# dsh-bvp — setup, build, and run.
#
# Multi-platform notes:
# - npm resolves the right esbuild binary per OS and CPU; no platform steps.
# - The gVisor sandbox (podman + runsc) is Linux-only. On macOS or without
#   runsc, the loop degrades to text-only instead of failing. `make check`
#   prints the right install hints for your platform.
# - The dsh CLI (stock Web UI) is a separate global install:
#   npm install -g @deepseek-ai/dsh

SHELL := /bin/bash
OS   := $(shell uname -s)
ARCH := $(shell uname -m)
STEEL_ARCH := $(if $(filter aarch64 arm64,$(ARCH)),arm64,amd64)

.PHONY: help setup check deps-dsh build web console hello clean steelcage-image steelcage-run steelcage-clean

help:
	@echo "dsh-bvp targets:"
	@echo "  make setup     install npm dependencies and verify the environment"
	@echo "  make check     verify dependencies only (node, dsh, podman, runsc, sudo)"
	@echo "  make deps-dsh  install the stock dsh CLI globally (needed for make web)"
	@echo "  make build     compile the dsh plugin bundle to dist/"
	@echo "  make web       stock dsh Web UI with the bvp tool loaded"
	@echo "  make console   run the loop in the terminal"
	@echo "  make hello     provider smoke test (one prompt through the adapter)"
	@echo "  make clean     remove dist/"
	@echo "  make steelcage-run    run the dev container (pulls the published image); PORT= to override"
	@echo "  make steelcage-image  dev path: build locally from the vendor deb (see steelcage/)"
	@echo "  make steelcage-clean  stop and remove the container and image"

setup:
	npm install
	@$(MAKE) --no-print-directory check

deps-dsh:
	npm install -g @deepseek-ai/dsh@latest

check:
	@echo "platform: $(OS) $(ARCH)"
	@node -e 'const v=process.versions.node.split(".").map(Number); process.exit(v[0]>=20?0:1)' \
		&& echo "node:     ok ($$(node --version))" \
		|| { echo "node:     MISSING or older than 20 — install Node.js 20+"; exit 1; }
	@node -e 'const v=process.versions.node.split(".").map(Number); process.exit(v[0]>24||(v[0]===24&&v[1]>=9)?0:1)' \
		|| echo "node:     WARNING — the stock dsh Web UI needs Node 24.9+; run 'nvm install && nvm use' (.nvmrc pins 24). Console mode runs on Node 20+."
	@command -v dsh >/dev/null 2>&1 \
		&& echo "dsh:      ok ($$(dsh --version 2>/dev/null | head -1)) — make web works" \
		|| echo "dsh:      MISSING — run 'make deps-dsh' (needed for make web only)"
	@command -v podman >/dev/null 2>&1 \
		&& echo "podman:   ok" \
		|| { if [ "$(OS)" = "Linux" ]; then \
		       echo "podman:   MISSING — sandbox needs it: apt/dnf install podman"; \
		     else \
		       echo "podman:   MISSING — sandbox needs it: brew install podman (then 'podman machine init')"; \
		     fi; }
	@if [ -n "$$BVP_RUNSC" ] && [ -x "$$BVP_RUNSC" ]; then \
	    echo "runsc:    ok ($$BVP_RUNSC)"; \
	  elif command -v runsc >/dev/null 2>&1; then \
	    echo "runsc:    ok ($$(command -v runsc))"; \
	  elif [ -x /usr/local/bin/runsc ]; then \
	    echo "runsc:    ok (/usr/local/bin/runsc)"; \
	  else \
	    echo "runsc:    MISSING — the gVisor runtime the sandbox needs"; \
	    if [ "$(OS)" = "Linux" ]; then \
	      echo "          install: gvisor.dev releases — runsc.$(if $(filter x86_64 amd64,$(ARCH)),x86_64,aarch64) for $(ARCH), into /usr/local/bin"; \
	    else \
	      echo "          gVisor does not run on $(OS) — the loop degrades to text-only"; \
	    fi; \
	  fi
	@sudo -n true 2>/dev/null \
		&& echo "sudo:     ok (passwordless — the sandbox podman bridge needs it)" \
		|| echo "sudo:     MISSING passwordless sudo — the sandbox needs 'sudo podman'; set NOPASSWD or expect text-only"
	@test -f .env.local \
		&& echo ".env.local: present" \
		|| echo ".env.local: MISSING — cp .env.example .env.local, then fill in your key"

build:
	npm run build

web: build
	./bin/dsh-bvp.mjs --web

console:
	npm start

hello:
	npm run hello

clean:
	rm -rf dist

# --- Steelcage dev container (see steelcage/README.md) ----------------------

steelcage-image:
	@test -f steelcage/steelcage_0.18.0_$(STEEL_ARCH).deb || { echo "steelcage: missing steelcage/steelcage_0.18.0_$(STEEL_ARCH).deb — fetch it first, see steelcage/README.md"; exit 1; }
	sudo podman build -t steelcage-dev:0.18.0 --build-arg STEEL_ARCH=$(STEEL_ARCH) steelcage/

steelcage-run:
	./steelcage/run.sh $(PORT)

steelcage-clean:
	-sudo podman rm -f steelcage-dev
	-sudo podman rmi steelcage-dev:0.18.0