"""平台记录数据处理工作进程，不加载 Label Studio 组件。"""
import json
import logging
import socket
import sys
from pathlib import Path

import record_codec

PROTOCOL_VERSION = 1


def deny_network(*args, **kwargs):
    raise OSError("NETWORK_DISABLED")


def execute(job: Path) -> dict:
    try:
        request = json.loads((job / "request.json").read_text(encoding="utf-8"))
        data = record_codec.run(job, request)
        return {"protocolVersion": PROTOCOL_VERSION, "ok": True, "data": data}
    except Exception as exc:
        logging.exception("平台记录数据处理失败")
        message = str(exc)[:300] if isinstance(exc, (ValueError, KeyError, TypeError)) else "记录数据处理失败"
        return {
            "protocolVersion": PROTOCOL_VERSION,
            "ok": False,
            "error": {"code": type(exc).__name__, "message": message},
        }


if __name__ == "__main__":
    # Worker output is a UTF-8 protocol, independent of the Windows console code page.
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    logging.basicConfig(stream=sys.stderr, level=logging.WARNING)
    socket.socket.connect = deny_network
    socket.socket.connect_ex = deny_network
    response = execute(Path(sys.argv[1]).resolve(strict=True))
    print(json.dumps(response, ensure_ascii=False, allow_nan=False))
    sys.exit(0 if response["ok"] else 1)
