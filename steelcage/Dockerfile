# Steelcage v0.18.0 dev image — app-layer bake.
#
# The host/VM underneath MUST provide /dev/kvm (nested virtualization on a Mac
# means: Lima vz VM with nestedVirtualization, then the container inside it).
# The userns sysctl (kernel.apparmor_restrict_unprivileged_userns=0) is also a
# VM-kernel setting — install the vendor's 60-steelcage-userns.conf there once.
#
# Build (arm64 on the Mac VM, amd64 on the Linux box):
#   sudo podman build -t steelcage-dev:0.18.0 --build-arg STEEL_ARCH=arm64 .
#
# Run (host must have /dev/kvm; run.sh carries the proven flag set):
#   ./run.sh 8080        (self-elevates with sudo when needed)
#   curl -s localhost:8080/v1/turn -d '{"session_id":"s1","input":{"text":"hi"}}'
#
# Your own agent: mount it and override the CMD (args after the image name).
# Use the same flags as run.sh (the proven set is in the README):
#   podman run --rm -it --device /dev/kvm --cap-add ALL \
#     --security-opt seccomp=unconfined --security-opt apparmor=unconfined \
#     --security-opt label=disable \
#     -v ~/myagent:/agent -p 127.0.0.1:8080:8080 \
#     steelcage-dev:0.18.0 /usr/bin/python3 /agent/agent.py

ARG BASE=ubuntu:24.04
FROM ${BASE}

ARG STEEL_ARCH=amd64
ARG STEEL_VERSION=0.18.0

COPY steelcage_${STEEL_VERSION}_${STEEL_ARCH}.deb /tmp/steel.deb

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends python3; \
    rm -rf /var/lib/apt/lists/*; \
    mkdir -p /opt/steelcage; \
    dpkg-deb -x /tmp/steel.deb /opt/steelcage; \
    rm /tmp/steel.deb; \
    # fail the build if the binary's shared libs are missing
    ! ldd /opt/steelcage/usr/bin/steel-serve 2>/dev/null | grep -q "not found"

# Flags BEFORE the program positional — [ARGS]... swallows trailing flags into
# the worker. Inside the container we run as root: uid mapping works via
# CAP_SETUID, so --jail-shared-uid is not needed; cgroup is still skipped
# because the container's /sys/fs/cgroup is not writable for the jail root.
EXPOSE 8080
ENTRYPOINT ["/opt/steelcage/usr/bin/steel-serve", \
            "--listen", "0.0.0.0:8080", \
            "--jail-no-cgroup"]
CMD ["/usr/bin/python3", "/opt/steelcage/usr/share/steelcage/examples/hello_agent.py"]