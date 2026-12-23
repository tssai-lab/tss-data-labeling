#!/usr/bin/env bash
# 通过已验证的SSH连接发送文件，不依赖远端SFTP或SCP程序。
set -Eeuo pipefail
if [[ $# != 3 ]]; then
    echo '用法：upload_release.sh 本地文件 远端临时文件 单次限时（如300s）' >&2
    exit 64
fi
upload_source=$1
upload_destination=$2
upload_duration=$3
if [[ ! -f $upload_source || ! -s $upload_source ]]; then
    echo '待上传文件不存在或为空。' >&2
    exit 64
fi
if [[ ! $upload_destination =~ ^/var/tmp/tss-labeling-[0-9a-f]{40}-[0-9]+-[0-9]+(\.tar\.gz|-tool\.py)$ ]]; then
    echo '远端路径不符合本次标注发布临时文件规则。' >&2
    exit 64
fi
if [[ ! $upload_duration =~ ^[1-9][0-9]*s$ ]]; then
    echo '上传限时必须为正整数秒，例如300s。' >&2
    exit 64
fi
upload_size=$(stat -c %s "$upload_source")
upload_digest=$(sha256sum "$upload_source" | cut -d ' ' -f1)
upload_receiver=$(cat <<'RECEIVER'
set -Eeuo pipefail
umask 077
[[ $# == 3 ]]
destination=$1
expected_size=$2
expected_digest=$3
[[ ${destination##*/} =~ ^tss-labeling-[0-9a-f]{40}-[0-9]+-[0-9]+(\.tar\.gz|-tool\.py)$ ]]
[[ $expected_size =~ ^[1-9][0-9]*$ && $expected_digest =~ ^[0-9a-f]{64}$ ]]
[[ ! -L $destination && ( ! -e $destination || -f $destination ) ]]
partial=$(mktemp "${destination}.part.XXXXXX")
trap 'rm -f -- "$partial"' EXIT
cat > "$partial"
actual_size=$(stat -c %s "$partial")
if [[ $actual_size != "$expected_size" ]]; then
    printf '接收不完整：期望%s字节，实际%s字节。\n' "$expected_size" "$actual_size" >&2
    exit 1
fi
printf '%s  %s\n' "$expected_digest" "$partial" | sha256sum -c -
mv -fT -- "$partial" "$destination"
trap - EXIT
printf '接收并校验完成：%s（%s字节）\n' "$destination" "$actual_size"
RECEIVER
)
# 接收程序放在命令参数中，标准输入只传文件内容；使用POSIX引用保护远端命令参数。
upload_command=$(python3 -c 'import shlex, sys; print(shlex.join(["bash", "-c", sys.argv[1], "--", *sys.argv[2:]]))' \
    "$upload_receiver" "$upload_destination" "$upload_size" "$upload_digest")
upload_status=1
for upload_attempt in 1 2; do
    printf '通过SSH文件流上传 %s，第%s/2次，单次限时%s，共%s字节\n' \
        "$(basename "$upload_source")" "$upload_attempt" "$upload_duration" "$upload_size"
    if timeout --kill-after=10s "$upload_duration" ssh -T labeling-target "$upload_command" < "$upload_source"; then
        printf '上传完成：%s\n' "$(basename "$upload_source")"
        exit 0
    else
        upload_status=$?
        if [[ $upload_status == 124 ]]; then
            printf '::warning::SSH文件流上传超时（%s），退出码124；请检查服务器接收进程、磁盘和网络。\n' "$upload_duration" >&2
        else
            printf '::warning::SSH文件流上传失败，退出码%s；具体连接或接收错误见上方日志。\n' "$upload_status" >&2
        fi
    fi
done
exit "$upload_status"
