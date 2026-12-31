"""Isolated, bounded extraction of uploaded documents."""
from pathlib import Path
import json
import os
import subprocess
import sys


class ParseFailure(Exception):
    pass


def parse(raw, ext, seconds):
    # Keep credentials, database settings and the web process out of the parser.
    env = {k: os.environ[k] for k in ("SystemRoot", "PATH", "TEMP", "TMP", "LANG") if k in os.environ}
    if ext in ("doc", "ppt"):
        env["HOME"] = os.path.expanduser("~")
    try:
        result = subprocess.run(
            [sys.executable, "-I", str(Path(__file__).with_name("worker.py")), ext],
            input=raw, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env,
            timeout=max(.01, min(60, seconds)), check=False,
        )
    except subprocess.TimeoutExpired:
        raise ParseFailure("Document parsing timed out. Try a smaller file.") from None
    if result.returncode:
        raise ParseFailure("Could not safely parse the document. Check its size and format.")
    data = json.loads(result.stdout)
    if "error" in data:
        raise ParseFailure(data["error"])
    return data["sections"]
