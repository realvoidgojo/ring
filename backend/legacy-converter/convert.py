import sys
from pathlib import Path
import subprocess
import olefile

kind = sys.argv[1]
if kind not in ("doc", "ppt"):
    sys.exit(2)
path = Path("/tmp/input." + kind)
path.write_bytes(sys.stdin.buffer.read(25 * 1024**2))
with olefile.OleFileIO(path) as document:
    for entry in document.listdir(storages=True):
        if any(x.lower() in {"macros", "vba", "_vba_project_cur", "encryptedpackage", "objectpool"} for x in entry):
            sys.exit(3)
profile = Path("/tmp/profile/user")
profile.mkdir(parents=True)
(profile / "registrymodifications.xcu").write_text(
    '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
    '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
    '<prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>'
    '</item></oor:items>'
)
subprocess.run(["soffice", "-env:UserInstallation=file:///tmp/profile", "--headless",
                "--norestore", "--convert-to", kind+"x", "--outdir", "/tmp", str(path)],
               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=40)
result = path.with_suffix("." + kind + "x")
if result.stat().st_size > 25 * 1024**2:
    sys.exit(4)
sys.stdout.buffer.write(result.read_bytes())
