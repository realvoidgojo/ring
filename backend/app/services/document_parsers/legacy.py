"""Legacy binary Office conversion runs only in a disposable offline container."""
import subprocess


def convert(raw, ext):
    # Never mount host paths, tokens or the Docker socket into the converter.
    output = subprocess.run([
        "docker", "run", "--rm", "--pull=never", "--network=none",
        "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
        "--memory=512m", "--cpus=1", "--pids-limit=96", "--user=10001:10001",
        "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=128m", "-i",
        "ring-office-converter:1", ext,
    ], input=raw, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=50)
    if output.returncode or not output.stdout.startswith(b"PK"):
        raise ValueError("Legacy conversion failed. Check for encryption or save in a modern Office format.")
    return output.stdout
