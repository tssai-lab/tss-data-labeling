#!/usr/bin/env bash
# 仅由授权部署流程执行，不在本地测试中操作真实服务。
set -Eeuo pipefail
log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }
umask 022
[[ $EUID == 0 && $# == 4 ]]
artifact=$1 digest=$2 revision=$3 bundle_tool=$4
[[ $revision =~ ^[0-9a-f]{40}$ && $digest =~ ^[0-9a-f]{64}$ ]]
[[ $artifact =~ ^/var/tmp/tss-labeling-[0-9a-f]{40}-[0-9]+-[0-9]+\.tar\.gz$ ]]
[[ $bundle_tool == "${artifact%.tar.gz}-tool.py" ]]
[[ -f $artifact && ! -L $artifact && -f $bundle_tool && ! -L $bundle_tool ]]
log '校验上传发布包的 SHA-256'
printf '%s  %s\n' "$digest" "$artifact" | sha256sum -c -
exec 9>/run/lock/tss-labeling-release.lock
log '等待部署锁，最长 120 秒'
flock -w 120 9
log '已取得部署锁，检查运行环境与当前服务'
base=/opt/tss-labeling-service
target=$base/tss-labeling-service.jar
dropin=/etc/systemd/system/tss-labeling.service.d/30-record-data.conf
worker_unit=/etc/systemd/system/tss-labeling-model-worker@.service
[[ -d $base && ! -L $base && -f $target ]]
if [[ -L $target ]]; then [[ $(readlink "$target") == "$base/current/service.jar" ]]; fi
if [[ -x $base/runtimes/python3.11/bin/python3.11 ]]; then
    python_bin=$base/runtimes/python3.11/bin/python3.11
elif ! python_bin=$(command -v python3.11); then echo 'python3.11 with venv must be available before deployment.' >&2; exit 1; fi
"$python_bin" -c 'import sys; assert sys.version_info[:2] == (3, 11)'
command -v psql >/dev/null
systemctl is-active --quiet tss-labeling.service
curl -fsS --max-time 10 http://127.0.0.1:8083/api/labeling/v1/health >/dev/null
mapfile -t active_workers < <(systemctl list-units --type=service --state=active --plain --no-legend 'tss-labeling-model-worker@*.service' | awk '$1 ~ /^tss-labeling-model-worker@.*\.service$/ {print $1}')
install -d -m 755 "$base/releases"
install -d -m 700 "$base/backups"
release=$(mktemp -d "$base/releases/${revision}.XXXXXX")
chmod 755 "$release"
log '验证并解包发布内容'
"$python_bin" "$bundle_tool" verify "$artifact" --revision "$revision" --destination "$release" >/dev/null
log '创建独立 Python 环境'
"$python_bin" -m venv "$release/venv"
log '从发布包离线安装 Python 依赖'
"$release/venv/bin/python" -m pip install --no-index --require-hashes --find-links "$release/wheels" -r "$release/requirements.lock"
log '验证配置、结果与导出运行能力'
"$release/venv/bin/python" "$release/release/runtime_check.py" --record-adapter-root "$release/record-data-adapter"
log '备份原应用和运行配置'
backup=$(mktemp -d "$base/backups/${revision}.XXXXXX")
cp -pL "$target" "$backup/service.jar"
old_current=''
if [[ -e $base/current || -L $base/current ]]; then
    [[ -L $base/current ]]
    old_current=$(readlink "$base/current")
    [[ $old_current == "$base/releases/"* && -d $old_current ]]
fi
if [[ -e $dropin ]]; then [[ -f $dropin && ! -L $dropin ]]; cp -p "$dropin" "$backup/record-data.conf"; fi
if [[ -e $worker_unit || -L $worker_unit ]]; then [[ -f $worker_unit && ! -L $worker_unit ]]; cp -p "$worker_unit" "$backup/model-worker-unit.service"; fi
activated=false
finish() {
    local status=$?
    trap - EXIT
    set +e
    if [[ $status != 0 ]]; then
        if [[ $activated == true ]]; then
            echo 'Activation failed; restoring the previous JAR and runtime configuration.' >&2
            install -o root -g root -m 644 "$backup/service.jar" "${target}.next"
            mv -Tf "${target}.next" "$target"
            if [[ -n $old_current ]]; then
                ln -s "$old_current" "$base/.restore-current-$$"
                mv -Tf "$base/.restore-current-$$" "$base/current"
            elif [[ -L $base/current && $(readlink "$base/current") == "$release" ]]; then
                rm -- "$base/current"
            fi
            if [[ -f $backup/record-data.conf ]]; then install -m 644 "$backup/record-data.conf" "$dropin"; else rm -f -- "$dropin"; fi
            if [[ -f $backup/model-worker-unit.service ]]; then
                install -o root -g root -m 644 "$backup/model-worker-unit.service" "$worker_unit"
            else
                rm -f -- "$worker_unit"
            fi
            systemctl daemon-reload
        fi
        if [[ $activated == true ]] || ! systemctl is-active --quiet tss-labeling.service; then
            systemctl restart tss-labeling.service || echo 'Previous service did not restart; inspect migrations before restoring the database.' >&2
        fi
        if [[ $activated == true ]]; then
            local worker
            for worker in "${active_workers[@]}"; do
                systemctl restart "$worker" || echo "Previous model worker did not restart: $worker" >&2
            done
        fi
        echo "Database backup and failed release retained: $backup; $release" >&2
    fi
    rm -f -- "$artifact" "$bundle_tool"
    exit "$status"
}
trap finish EXIT
service_pid=$(systemctl show tss-labeling.service --property MainPID --value)
log '开始数据库备份，具体停写和备份步骤由备份工具执行'
"$python_bin" "$release/release/backup_database.py" --pid "$service_pid" --output "$backup/labeling.dump"
log '数据库备份完成，切换新应用和运行配置'
activated=true
install -d -m 755 "$(dirname "$dropin")"
cat > "$release/runtime.env" <<EOF
LABELING_RECORD_DATA_PYTHON=$base/current/venv/bin/python
LABELING_RECORD_DATA_ADAPTER_ROOT=$base/current/record-data-adapter
EOF
cat > "$release/record-data.conf" <<EOF
[Service]
EnvironmentFile=$base/current/runtime.env
EOF
install -m 644 "$release/record-data.conf" "$dropin"
install -o root -g root -m 644 "$release/deploy/tss-labeling-model-worker@.service" "$worker_unit"
ln -s "$release" "$base/.current-$$"
mv -Tf "$base/.current-$$" "$base/current"
ln -s "$base/current/service.jar" "$base/.jar-$$"
mv -Tf "$base/.jar-$$" "$target"
systemctl daemon-reload
log '重启标注服务'
systemctl restart tss-labeling.service
for worker in "${active_workers[@]}"; do
    log "重启已启用的标注模型 Worker：$worker"
    systemctl restart "$worker"
    systemctl is-active --quiet "$worker"
done
for attempt in {1..15}; do
    log "就绪检查：第 $attempt/15 次"
    if systemctl is-active --quiet tss-labeling.service && \
       readiness=$(curl -fsS --max-time 15 http://127.0.0.1:8083/api/labeling/v1/health/ready) && \
       "$python_bin" -c 'import json,sys; r=json.load(sys.stdin); assert r.get("status")=="UP" and r.get("apiContract")=="labeling-record-workbench-v1" and int(r.get("databaseMigration","0"))>=45' <<< "$readiness"; then
        printf '%s\n' "$revision" > "$base/deployed-revision"
        printf '%s\n' "$backup" > "$base/previous-backup"
        echo "Labeling release activated: $revision"
        exit 0
    fi
    sleep 2
done
echo 'Readiness failed; restoring the previous application. Database migrations are not reversed automatically.' >&2
exit 1
