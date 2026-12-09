#!/usr/bin/env bash
# PRD-12 AC-3 (FR-3): every running container of the Compose project is hardened. Reads
# `docker inspect` only, so it checks what Docker actually applied, not what the YAML says:
#   - a non-root user (the effective user: the Compose `user:` or the image's USER);
#   - no capabilities (CapDrop ALL, CapAdd empty), no-new-privileges, not privileged;
#   - a read-only root filesystem;
#   - memory, CPU and pids limits;
#   - rotated json-file logs;
#   - no Docker socket mounted and no host PID or network namespace.
# Prints one line per container and exits 1 if any check fails. Usage: scripts/hardening-check.sh
set -euo pipefail
PROJECT=${COMPOSE_PROJECT:-testgrid}

ids=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT")
[ -n "$ids" ] || { echo "no running containers in Compose project $PROJECT (make up first)"; exit 1; }

fail=0
printf '%-22s %-12s %-8s %-7s %-7s %-6s %-6s %-6s %-9s %-6s %s\n' \
  container user capdrop capadd nnp rootro memMiB cpus pids logs socket
for id in $ids; do
  line=$(docker inspect "$id" --format '{{.Name}}|{{.Config.User}}|{{json .HostConfig.CapDrop}}|{{json .HostConfig.CapAdd}}|{{json .HostConfig.SecurityOpt}}|{{.HostConfig.ReadonlyRootfs}}|{{.HostConfig.Memory}}|{{.HostConfig.NanoCpus}}|{{.HostConfig.PidsLimit}}|{{.HostConfig.LogConfig.Type}}:{{index .HostConfig.LogConfig.Config "max-size"}}/{{index .HostConfig.LogConfig.Config "max-file"}}|{{.HostConfig.Privileged}}|{{.HostConfig.PidMode}}|{{.HostConfig.NetworkMode}}')
  IFS='|' read -r name user capdrop capadd secopt rootro mem cpus pids logs privileged pidmode netmode <<<"$line"
  name=${name#/}
  mounts=$(docker inspect "$id" --format '{{range .Mounts}}{{.Source}} {{end}}')
  socket=no
  case "$mounts" in *docker.sock*) socket=YES ;; esac

  bad=()
  case "$user" in ''|root|0|0:*|root:*) bad+=("runs as root") ;; esac
  [ "$capdrop" = '["ALL"]' ] || bad+=("CapDrop=$capdrop")
  [ "$capadd" = 'null' ] || [ "$capadd" = '[]' ] || bad+=("CapAdd=$capadd")
  case "$secopt" in *no-new-privileges*) nnp=yes ;; *) nnp=no; bad+=("no no-new-privileges") ;; esac
  [ "$rootro" = true ] || bad+=("root filesystem writable")
  [ "$mem" -gt 0 ] || bad+=("no memory limit")
  [ "$cpus" -gt 0 ] || bad+=("no CPU limit")
  [ "${pids:-0}" != '<no value>' ] && [ "${pids:-0}" -gt 0 ] || bad+=("no pids limit")
  case "$logs" in json-file:*/*) [ "$logs" != 'json-file:/' ] || bad+=("logs not rotated") ;; *) bad+=("log driver $logs") ;; esac
  [ "$socket" = no ] || bad+=("Docker socket mounted")
  [ "$privileged" = false ] || bad+=("privileged")
  [ "$pidmode" != host ] || bad+=("host PID namespace")
  [ "$netmode" != host ] || bad+=("host network")

  printf '%-22s %-12s %-8s %-7s %-7s %-6s %-6s %-6s %-9s %-6s %s\n' \
    "$name" "${user:-<image>}" "$capdrop" "$capadd" "$nnp" "$rootro" "$((mem / 1048576))" \
    "$(awk -v n="$cpus" 'BEGIN{printf "%.2f", n/1e9}')" "$pids" "${logs#json-file:}" "$socket"
  if [ "${#bad[@]}" -gt 0 ]; then
    echo "  FAIL $name: ${bad[*]}"
    fail=1
  fi
done

if [ "$fail" -eq 0 ]; then echo "hardening-check OK"; else echo "hardening-check FAILED"; fi
exit "$fail"
