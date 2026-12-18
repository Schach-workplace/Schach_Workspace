"""Generate per-host MinIO credentials and a private TLS certificate."""

import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile


def openssl_path():
    executable = shutil.which("openssl")
    if executable:
        return executable
    git = shutil.which("git")
    if os.name == "nt" and git:
        bundled = Path(git).resolve().parent.parent / "usr/bin/openssl.exe"
        if bundled.is_file():
            return str(bundled)
    raise SystemExit("OpenSSL is required to generate the private MinIO certificates.")


def generate_tls(directory):
    executable = openssl_path()
    server = directory / "server"
    server.mkdir()

    def run(*arguments):
        subprocess.run([executable, *map(str, arguments)], cwd=directory, check=True)

    run("genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256", "-out", "ca.key")
    run("req", "-x509", "-new", "-key", "ca.key", "-sha256", "-days", "3650",
        "-subj", "/CN=Schach MinIO CA", "-addext", "basicConstraints=critical,CA:TRUE",
        "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-out", "ca.crt")
    run("genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256", "-out", "server/private.key")
    run("req", "-new", "-key", "server/private.key", "-subj", "/CN=minio", "-out", "server.csr")
    extensions = directory / "server.ext"
    extensions.write_text("basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n"
                          "extendedKeyUsage=serverAuth\nsubjectAltName=DNS:minio\n", encoding="ascii")
    run("x509", "-req", "-in", "server.csr", "-CA", "ca.crt", "-CAkey", "ca.key",
        "-CAcreateserial", "-sha256", "-days", "365", "-extfile", "server.ext", "-out", "server/public.crt")
    run("verify", "-CAfile", "ca.crt", "-verify_hostname", "minio", "server/public.crt")
    for path in (directory / "ca.crt", server / "public.crt"):
        path.chmod(0o644)
    for path in (directory / "ca.key", server / "private.key"):
        path.chmod(0o600)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", default=".env.minio")
    parser.add_argument("--tls-dir", default="deploy/secrets/minio-tls")
    args = parser.parse_args()
    env = Path(args.env_file).resolve()
    tls = Path(args.tls_dir).resolve()
    if env.exists() or tls.exists():
        if env.is_file() and all((tls / name).is_file() for name in ("ca.crt", "server/public.crt", "server/private.key")):
            print(f"Existing MinIO configuration found at {env.name}.")
            return
        raise SystemExit("A partial MinIO configuration exists. Review it before generating credentials.")

    os.umask(0o077)
    tls.parent.mkdir(parents=True, exist_ok=True)
    env.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".minio-", dir=tls.parent) as temporary:
        staging = Path(temporary) / "tls"
        staging.mkdir()
        generate_tls(staging)
        staging.rename(tls)

    tls_path = Path(os.path.relpath(tls, Path.cwd())).as_posix()
    entries = {
        "MINIO_ROOT_USER": "schach-root-" + secrets.token_hex(6),
        "MINIO_ROOT_PASSWORD": secrets.token_hex(32),
        "MINIO_APP_ACCESS_KEY": "schach-" + secrets.token_hex(6),
        "MINIO_APP_SECRET_KEY": secrets.token_hex(32),
        "MINIO_BUCKET": "schach-media",
        "MINIO_TLS_DIR": json.dumps("./" + tls_path),
    }
    with env.open("x", encoding="utf-8") as out:
        out.write("# Private per-host credentials. Keep this file out of Git.\n")
        for name, value in entries.items():
            out.write(f"{name}={value}\n")
    env.chmod(0o600)
    print(f"Created private MinIO credentials and TLS configuration for {env.name}.")


if __name__ == "__main__":
    main()
