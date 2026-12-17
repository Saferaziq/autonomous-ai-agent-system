#!/bin/sh
# Install as an Owner-controlled forced command for the unprivileged health account.
set -eu
[ "${SSH_ORIGINAL_COMMAND-}" = 'report-v1' ] || exit 126
export LC_ALL=C
PATH=/usr/bin:/bin
export PATH
uptime_s=$(awk 'NR==1 {printf "%d", $1}' /proc/uptime)
load=$(awk 'NR==1 {print $1}' /proc/loadavg)
memory=$(awk '$1=="MemAvailable:" {print $2}' /proc/meminfo)
disk=$(df -P / | awk 'NR==2 {sub(/%$/, "", $5); print $5}')
[ -n "$uptime_s" ] && [ -n "$load" ] && [ -n "$memory" ] && [ -n "$disk" ]
printf '{"version":1,"uptime_seconds":%s,"load_1m":%s,"memory_available_kib":%s,"root_use_percent":%s}\n' "$uptime_s" "$load" "$memory" "$disk"
