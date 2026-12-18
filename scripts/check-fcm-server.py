"""Check deployed Firebase server credentials without printing secrets or sending a push."""

import json
import os
import re
import shutil
import subprocess


def main():
    project = os.getenv("COMPOSE_PROJECT_NAME") or "schach-workspace"
    expected = os.getenv("EXPECTED_FIREBASE_PROJECT")
    if not shutil.which("docker") or not shutil.which("openssl"):
        raise SystemExit("FAIL: Docker and OpenSSL must be installed on the host.")

    apps = subprocess.run([
        "docker", "ps", "-q", "--filter", f"label=com.docker.compose.project={project}",
        "--filter", "label=com.docker.compose.service=app",
    ], capture_output=True, text=True)
    if apps.returncode:
        raise SystemExit("FAIL: Cannot access Docker. Run as the deployment user.")
    containers = apps.stdout.split()
    if not containers:
        raise SystemExit(f"FAIL: No running app container found for {project}.")

    probe = '''p=${FCM_SERVICE_ACCOUNT_FILE:-}
[ -n "$p" ] || exit 20
[ -f "$p" ] && [ -r "$p" ] || exit 21
head -c 1048577 -- "$p"'''
    failed = False
    for cid in containers:
        result = subprocess.run(["docker", "exec", cid, "sh", "-c", probe], capture_output=True)
        problem = {
            20: "FCM_SERVICE_ACCOUNT_FILE is unset",
            21: "configured service-account file is missing or unreadable",
        }.get(result.returncode)
        if result.returncode and not problem:
            problem = "unable to read the file inside the app container"

        if not problem:
            try:
                if len(result.stdout) > 1048576:
                    raise ValueError()
                account = json.loads(result.stdout)
                if not isinstance(account, dict) or account.get("type") != "service_account":
                    raise ValueError()
                pid = account.get("project_id", "")
                if (not isinstance(pid, str) or not re.fullmatch(r"[a-z][a-z0-9-]{4,62}", pid)
                        or account.get("token_uri") != "https://oauth2.googleapis.com/token"
                        or not isinstance(account.get("client_email"), str) or not account["client_email"].strip()
                        or not isinstance(account.get("private_key"), str) or not account["private_key"].strip()):
                    raise ValueError()
            except (ValueError, UnicodeDecodeError):
                problem = "expected a Firebase server service-account JSON"

        if not problem:
            key = subprocess.run(["openssl", "rsa", "-check", "-noout", "-passin", "pass:"],
                                 input=account["private_key"].encode(), stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL)
            if key.returncode:
                problem = "the service-account RSA key could not be parsed"
            elif expected and expected != pid:
                problem = "Firebase project does not match the Android app"

        if problem:
            failed = True
            print(f"{cid}: FAIL - {problem}")
        else:
            print(f"{cid}: PASS - FCM service account configured for Firebase project {pid}")
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
