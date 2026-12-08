#!/usr/bin/env bash
# Run the steelcage dev container. The host/VM must provide /dev/kvm.
# Usage: ./run.sh [host-port]   (default 8080; re-execs with sudo when needed)
#
# Flag set proven 2026-12-08 (kernel 6.8, podman): the worker jail's
# "making mounts private" step needs the full capability set — SYS_ADMIN
# alone is not enough — and the default seccomp/apparmor profiles must be
# lifted. Still applies: the VM boundary plus Steelcage's own jail (userns,
# mount ns, pivot_root, uid mapping, one KVM VM per session).
set -euo pipefail

# Rootful podman storage holds the image; re-exec as root when invoked plainly.
if [ "$(id -u)" -ne 0 ] && [ -z "${STEELCAGE_SUDO:-}" ]; then
  exec env STEELCAGE_SUDO=1 sudo "$0" "$@"
fi

PORT="${1:-8080}"
# Published multi-arch image is the normal path: run pulls it when missing.
# STEELCAGE_IMAGE overrides (e.g. a local dev build: localhost/steelcage-dev:0.18.0).
IMAGE="${STEELCAGE_IMAGE:-ghcr.io/weslien/steelcage-dev:0.18.0}"

command -v podman >/dev/null 2>&1 && ENGINE=podman || ENGINE=docker

[ -e /dev/kvm ] || { echo "no /dev/kvm on this host — nested virtualization missing?" >&2; exit 1; }

exec "$ENGINE" run --rm -d --name steelcage-dev \
  --device /dev/kvm \
  --cap-add ALL \
  --security-opt seccomp=unconfined \
  --security-opt apparmor=unconfined \
  --security-opt label=disable \
  -p "127.0.0.1:${PORT}:8080" \
  "$IMAGE"