# steelcage-dev container

Steelcage v0.18.0 plus the starter agent, baked into one image.
Proven end-to-end 2026-12-08: bare-metal turns on a Linux host, and
container turns (warm-fork replies) on kernel 6.8.0-147 with podman.

## Pull and run (private registry)

The image is published multi-arch (amd64 + arm64) at
`ghcr.io/weslien/steelcage-dev:0.18.0`. The package is PRIVATE: the image
carries the vendor's binary, and redistribution rights are not ours to
grant. Pulling needs a one-time login with a PAT that has read:packages:

    limactl shell steel           # on the Mac, enter the VM
    sudo podman login ghcr.io     # user: your GitHub user; password: the PAT
    exit

Then `./run.sh` pulls when missing:

    ./run.sh                      # serve on 127.0.0.1:8080
    ./run.sh 8081                 # or another port

From a Mac with the VM logged in, no git and no repo needed — one line:

    limactl shell steel -- sudo podman run -d --name steelcage-dev \
      --device /dev/kvm --cap-add ALL \
      --security-opt seccomp=unconfined --security-opt apparmor=unconfined \
      --security-opt label=disable \
      -p 127.0.0.1:8081:8080 ghcr.io/weslien/steelcage-dev:0.18.0

The login lives in the VM's root podman storage. The run command uses
`sudo podman` inside the VM, so a login on the Mac host does not count.
Without registry access, build from the deb — the dev path below.

## What the image bakes vs what the host provides

| Layer | Contents |
|---|---|
| Image | `steel-serve`, `steel-jail-probe`, `steel-agent-check` (from the deb, extracted — no maintainer scripts), the starter agent, python3, ENTRYPOINT with the correct flag order |
| Host/VM | `/dev/kvm`, the userns sysctl, and a container runtime |

An image alone cannot grant `/dev/kvm` or sysctls — those are kernel and
hypervisor settings. On a Mac the VM under the container must be Lima
(`vmType: vz` + nested virtualization); OrbStack and Docker Desktop cannot
provide KVM. The userns sysctl fix lives in
`/etc/sysctl.d/60-steelcage-userns.conf` on the VM (persistent).

## Dev path: get the deb

Only needed to modify the image, or when the registry is unreachable.
The build context needs `steelcage_0.18.0_<arch>.deb` next to the Dockerfile.
Steelcage ships via filebin links in the release email — they expire within
days, so mirror the deb as soon as a release lands. Direct file pattern:

    https://filebin.varnish-software.com/<bin>/steelcage_0.18.0_arm64.deb

The whole bin as a zip: `https://filebin.varnish-software.com/archive/<bin>/zip`.

## Build

arm64 (Mac — inside the Lima VM; the deb ships arm64):

    sudo podman build -t steelcage-dev:0.18.0 --build-arg STEEL_ARCH=arm64 .

amd64 (Linux box):

    sudo podman build -t steelcage-dev:0.18.0 --build-arg STEEL_ARCH=amd64 .

From the repo root, `make steelcage-image` picks the architecture for you.

## Smoke test

    curl -s localhost:8080/v1/turn -d '{"session_id":"s1","input":{"text":"hi"}}'

`./run.sh` self-elevates with sudo and publishes 127.0.0.1:8080. On the Mac
the port chain is: container :8080 → (publish) VM localhost:8080 → (Lima
automatic forward) Mac localhost:8080.

## Your own agent

Mount it and override the CMD — args after the image name replace the CMD:

    sudo podman run --rm -d --device /dev/kvm --cap-add ALL \
      --security-opt seccomp=unconfined --security-opt apparmor=unconfined \
      --security-opt label=disable \
      -v ~/myagent:/agent -p 127.0.0.1:8080:8080 \
      steelcage-dev:0.18.0 /usr/bin/python3 /agent/agent.py

Validate the contract before serving: `steel-agent-check` inside the image
runs the worker as a plain subprocess (no KVM needed).

## Why these runtime flags (empirical matrix, 2026-12-08)

The worker jail's "making mounts private" step fails inside containers with
default settings. Tested on kernel 6.8.0-147 + podman:

| Flags | Result |
|---|---|
| (none) | EPERM at "making mounts private" |
| `--cap-add SYS_ADMIN --security-opt seccomp=unconfined` | EPERM — dmesg clean, so not an LSM |
| `--cap-add ALL` + seccomp/apparmor/label unconfined | **WORKS** — warm-fork turns answered |
| `--privileged` | WORKS |

The full capability set is the proven floor; a smaller set was not bisected.
`--privileged` also works but additionally lifts masked/ro paths and the
device cgroup — `--cap-add ALL` is the narrower choice.

## Lighter alternative (no container runtime)

Inside a dedicated VM the packaged systemd service is fewer moving parts:

    sudo dpkg -i steelcage_0.18.0_arm64.deb
    systemctl status steelcage

The unit runs as root with the full jail (cgroup ceilings + uid mapping) and
starts on boot; the packaged config targets the starter agent — check
`/etc/steelcage/steelcage.toml`. Do NOT `dpkg -i` on a shared host: the
vendor sysctl file relaxes a host-wide mitigation (read the file's header).
