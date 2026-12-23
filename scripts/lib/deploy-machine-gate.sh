# shellcheck shell=bash
# ══════════════════════════════════════════════════════════════════════════════
# deploy-machine-gate.sh — **部署机身份闸门**（被 source，不单独执行）
#
# 2026-12-22 用户裁定逐字：「加一个限制，非部署机不允许发布生产」。
# 生产发布入口必须在**部署机**（`~/.ssh/config` 的 `Host migao-deploy` 解析出的 HostName；
# 那台机器走 DHCP ⇒ **禁写死 IP**）。本机身份 = scutil LocalHostName / hostname -s / hostname
# （归一：小写、去尾点、去 `.local`）。
#
# 用法：
#   deploy_machine_require <ENV_PREFIX> [动作名]
#     ENV_PREFIX：读 <PREFIX>_SSH_ALIAS（缺省 migao-deploy）/ <PREFIX>_SSH_CONFIG / <PREFIX>_HOST_ID
#   返回：0 = 本机就是部署机；1 = 确定不是（已打印具名拒绝）；3 = 判不了（已打印原因 + 出口）
#
# 只判身份，不做任何写盘 / 网络动作（ssh -G 只解析配置，不连网）。
# ══════════════════════════════════════════════════════════════════════════════

deploy_machine_normalize_host() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -e 's/\.$//' -e 's/\.local$//'
}

deploy_machine_require() {
  local prefix=${1:?用法: deploy_machine_require <ENV_PREFIX> [动作名]}
  local action=${2:-发布生产}
  local alias_var="${prefix}_SSH_ALIAS"
  local config_var="${prefix}_SSH_CONFIG"
  local host_var="${prefix}_HOST_ID"
  local alias="${!alias_var:-migao-deploy}"
  local config="${!config_var:-}"
  local override="${!host_var:-}"
  local target rc=0 ids="" name id target_norm

  if ! command -v ssh >/dev/null 2>&1; then
    printf '✗ 不可判定（3）：ssh 不可用，读不到 SSH 别名 %s 的 HostName —— 判不了本机是不是部署机\n' "$alias" >&2
    return 3
  fi
  if [ -n "$config" ]; then
    target=$(ssh -G -F "$config" "$alias" 2>/dev/null) || rc=$?
  else
    target=$(ssh -G "$alias" 2>/dev/null) || rc=$?
  fi
  target=$(printf '%s\n' "$target" | awk '$1 == "hostname" { print $2; exit }')
  if [ "$rc" -ne 0 ] || [ -z "$target" ]; then
    printf '✗ 不可判定（3）：读不到 SSH 别名 %s 的 HostName（ssh -G 不可用 / ssh 配置不可读）\n' "$alias" >&2
    printf '   出口：确认 ssh 可用、~/.ssh/config 里有 Host %s 段（或用 %s=<配置文件>），再跑 --host-assert\n' \
      "$alias" "$config_var" >&2
    return 3
  fi

  if [ -n "$override" ]; then
    ids="$override"
  else
    if command -v scutil >/dev/null 2>&1; then
      name=$(scutil --get LocalHostName 2>/dev/null) || name=""
      [ -n "$name" ] && ids="${ids}${name}
${name}.local
"
    fi
    name=$(hostname -s 2>/dev/null) || name=""
    [ -n "$name" ] && ids="${ids}${name}
"
    name=$(hostname 2>/dev/null) || name=""
    [ -n "$name" ] && ids="${ids}${name}
"
  fi
  if [ -z "$ids" ]; then
    printf '✗ 不可判定（3）：读不到本机身份（scutil LocalHostName / hostname 都失败）—— 判不了是不是部署机\n' >&2
    printf '   出口：显式给读数 %s=$(hostname -s) 后重跑 --host-assert\n' "$host_var" >&2
    return 3
  fi

  echo "   部署机（SSH 别名 ${alias} → HostName）= ${target}"
  echo "   本机身份 = $(printf '%s\n' "$ids" | paste -sd' /' -)"
  target_norm=$(deploy_machine_normalize_host "$target")
  while IFS= read -r id; do
    [ -n "$id" ] || continue
    if [ "$(deploy_machine_normalize_host "$id")" = "$target_norm" ]; then
      echo "✅ 本机就是部署机（${target}）"
      return 0
    fi
  done <<< "$ids"

  printf '✗ 非部署机 ⇒ 拒绝%s（生产发布只能在部署机）\n' "$action" >&2
  printf '   本机 = %s\n' "$(printf '%s\n' "$ids" | head -1)" >&2
  printf "   部署机（SSH 别名 '%s'）的 HostName = %s\n" "$alias" "$target" >&2
  printf '   出口（三选一）：\n' >&2
  printf '     · **正确路径**：ssh %s 后在那台机器上跑本命令\n' "$alias" >&2
  printf "     · 这台**就是**部署机（别名指错了）：把 ~/.ssh/config 的 'Host %s' 段 HostName 改成 <本机 LocalHostName>.local，再跑 --host-assert 复验\n" "$alias" >&2
  printf '     · 只想看现场、不发布：只读命令（--check / scripts/prod-inspect.sh）\n' >&2
  return 1
}
