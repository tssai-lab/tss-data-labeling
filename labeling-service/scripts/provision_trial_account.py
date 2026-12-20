"""通过已有统一身份接口创建普通试用账号，并由标注管理员配置四类样本额度。"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import getpass
import json
import os
from pathlib import Path
import re
import secrets
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen
import uuid

CATEGORIES = ("IMAGE", "TIME_SERIES", "STRUCTURED", "SEMI_STRUCTURED")


def generate_password() -> str:
    # 使用易输入的小写字母和数字，避开 i、l、o、0、1 等易混淆字符。
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    while True:
        password = "".join(secrets.choice(alphabet) for _ in range(12))
        if any(char.isalpha() for char in password) and any(char.isdigit() for char in password):
            return password


def is_within(path: Path, directory: Path) -> bool:
    # relative_to 兼容系统 Python 3.8；不使用 Python 3.9 才新增的 is_relative_to。
    try:
        path.relative_to(directory)
        return True
    except ValueError:
        return False


def api(base_url: str, method: str, path: str, body: dict[str, Any] | None = None,
        token: str | None = None) -> Any:
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    request = Request(base_url + path, data=data, headers=headers, method=method)
    try:
        with urlopen(request, timeout=30) as response:
            value = json.load(response)
    except HTTPError as error:
        raise ValueError(f"接口 {path} 返回 HTTP {error.code}，请核对服务版本和账号权限") from None
    except (URLError, TimeoutError):
        raise ValueError(f"无法连接接口 {path}，请核对服务地址；没有将账号标记为可交付") from None
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise ValueError(f"接口 {path} 未返回有效 JSON") from None
    if not isinstance(value, dict) or ("code" in value and value["code"] != 200) or value.get("error"):
        raise ValueError(f"接口 {path} 拒绝请求，请在平台核对用户名、密码或权限")
    if "data" not in value:
        raise ValueError(f"接口 {path} 缺少 data 字段")
    return value["data"]


def login(base_url: str, username: str, password: str, required_role: int | None = None) -> str:
    value = api(base_url, "POST", "/api/user/login", {"type": "account", "username": username, "password": password})
    if not isinstance(value, dict) or not isinstance(value.get("token"), str) or not value["token"]:
        raise ValueError("统一登录没有返回令牌，未创建或交付试用账号")
    if required_role is not None and value.get("roleId") != required_role:
        raise ValueError("试用账号必须是统一身份普通用户，不能拥有平台管理角色")
    return value["token"]


def save_credentials(path: Path, value: dict[str, Any]) -> None:
    # 密码不进入终端、命令行参数或仓库；只保存到调用者指定的私有交付文件。
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW
    descriptor = os.open(path, flags, 0o600)
    os.fchmod(descriptor, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as output:
        json.dump(value, output, ensure_ascii=False, indent=2)
        output.write("\n")


def verify_quotas(rows: Any, limit: int) -> None:
    if not isinstance(rows, list) or len(rows) != len(CATEGORIES):
        raise ValueError("四类额度未全部返回，账号暂不可交付")
    by_category = {row.get("category"): row for row in rows if isinstance(row, dict)}
    if set(by_category) != set(CATEGORIES):
        raise ValueError("额度类别不完整或重复，账号暂不可交付")
    for row in by_category.values():
        if (row.get("limitSamples") != limit or type(row.get("usedSamples")) is not int
                or not 0 <= row["usedSamples"] <= limit or row.get("remainingSamples") != limit - row["usedSamples"]):
            raise ValueError("服务端额度读回与配置不一致，账号暂不可交付")


def provision(base_url: str, admin_user: str, admin_password: str, username: str,
              credentials: Path, limit: int = 5000) -> dict[str, Any]:
    admin_token = login(base_url, admin_user, admin_password)
    admin = api(base_url, "GET", "/api/labeling/v1/me", token=admin_token)
    if not isinstance(admin, dict) or admin.get("labelingAdmin") is not True:
        raise ValueError("该管理账号没有标注管理员权限，未创建试用账号")
    # 必须先确认线上已部署额度接口，避免先创建一个不受限制的试用账号。
    api(base_url, "GET", "/api/labeling/v1/me/sample-quotas", token=admin_token)
    if credentials.exists():
        saved = json.loads(credentials.read_text(encoding="utf-8"))
        if saved.get("username") != username or saved.get("baseUrl") != base_url or not saved.get("password"):
            raise ValueError("交付文件与目标账号或地址不匹配，拒绝覆盖")
    else:
        saved = {"username": username, "baseUrl": base_url,
                 "password": generate_password(),
                 "status": "PREPARED", "expiresAt": None}
        save_credentials(credentials, saved)
    try:
        # 首次运行注册；中断后使用已保存的密码恢复，绝不重置同名的未知账号。
        try:
            trial_token = login(base_url, username, saved["password"], required_role=3)
        except ValueError:
            if saved.get("status") != "PREPARED":
                raise ValueError("已创建账号登录失败，请人工核对，脚本不会重置密码") from None
            api(base_url, "POST", "/api/user/register/username", {
                "username": username, "password": saved["password"], "confirmPassword": saved["password"],
            })
            trial_token = login(base_url, username, saved["password"], required_role=3)
        actor = api(base_url, "GET", "/api/labeling/v1/me", token=trial_token)
        if not isinstance(actor, dict) or actor.get("labelingAdmin") is not False:
            raise ValueError("试用账号身份异常，不应拥有标注管理员权限")
        actor_id = str(uuid.UUID(actor["actorId"]))
        saved.update(actorId=actor_id, status="ACCOUNT_CREATED", quotaVerified=False)
        save_credentials(credentials, saved)
        limits = {category: limit for category in CATEGORIES}
        api(base_url, "PUT", f"/api/labeling/v1/admin/users/{actor_id}/sample-quotas", {
            "limits": limits, "reason": "盐城公司试用：四类分别累计生成 5000 个样本，不设到期时间，不重置已有用量",
        }, admin_token)
        rows = api(base_url, "GET", "/api/labeling/v1/me/sample-quotas", token=trial_token)
        verify_quotas(rows, limit)
        saved.update(status="READY", quotas=rows, quotaVerified=True,
                     verifiedAt=datetime.now(timezone.utc).isoformat())
        save_credentials(credentials, saved)
        return saved
    except Exception:
        saved["quotaVerified"] = False
        if saved.get("status") == "READY":
            saved["status"] = "NEEDS_VERIFICATION"
        save_credentials(credentials, saved)
        raise


def main() -> None:
    parser = argparse.ArgumentParser(description="创建普通试用账号，设置四类各 5000 条累计样本额度")
    parser.add_argument("--base-url", default="http://127.0.0.1:8001", help="统一前端入口，同时代理身份 API 与标注 API")
    parser.add_argument("--admin-user", required=True, help="已有标注管理员的登录用户名")
    parser.add_argument("--username", default="trialuser01")
    parser.add_argument("--credentials", type=Path, required=True, help="仓库外的私有账号交付 JSON 文件")
    args = parser.parse_args()
    parsed = urlparse(args.base_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.path not in ("", "/") or parsed.query or parsed.fragment or parsed.username or parsed.password:
        parser.error("base-url 必须是平台根地址，不能包含账号、路径、查询或片段")
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{5,19}", args.username):
        parser.error("试用用户名需要 6–20 位字母、数字或下划线，并以字母开头")
    credentials = args.credentials.expanduser().absolute()
    repository = Path(__file__).resolve().parents[2]
    if is_within(credentials.parent.resolve() / credentials.name, repository) or not credentials.parent.is_dir() or credentials.is_symlink():
        parser.error("交付文件必须保存在仓库外的已有目录中，不能是符号链接")
    try:
        value = provision(args.base_url.rstrip("/"), args.admin_user,
                          getpass.getpass("标注管理员登录密码（输入不显示）："), args.username, credentials)
    except (ValueError, OSError, KeyError) as error:
        raise SystemExit(f"设置未完成：{error}。请勿把未核验的账号交付给试用方。") from None
    print(f"设置并读回核验成功：{value['username']}，四类各 5000 条，不设到期时间。")
    print(f"账号密码仅保存在私有文件：{credentials}")


if __name__ == "__main__":
    main()
