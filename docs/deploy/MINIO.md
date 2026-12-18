# Self-hosted MinIO media storage

MinIO implements the S3 API already used by Connect. The Compose overlay runs a private MinIO service on the same host, persists its data in the `minio_data` Docker volume, and passes the app a bucket-scoped credential. PostgreSQL continues to store users, tasks, messages and metadata. The existing finance intake and report artifact volumes remain dedicated to those features.

The MinIO Community repository was archived in April 2026. Its historical container images are no longer maintained. This setup builds the latest tagged upstream security release from source. Production operators must own ongoing security patching or use a supported MinIO distribution. See the [upstream repository](https://github.com/minio/minio) and [security release](https://github.com/minio/minio/releases/tag/RELEASE.2025-10-15T17-29-55Z).

## Local development

Generate the local credentials and TLS certificate once, from the repository root. Python 3 and OpenSSL are required. Git for Windows' OpenSSL can also be used.

```powershell
python scripts/prepare-minio.py --env-file .env.minio.local --tls-dir data/local-runtime/minio-tls
docker compose --env-file .env.development --env-file .env.minio.local -f compose.yaml -f deploy/compose.livekit.yaml -f deploy/compose.minio.yaml up -d --build
```

The local profile logs email locally with SMTP disabled. If the existing database already contains Connect media, follow the migration steps below before starting the app with the MinIO overlay.

## Deployment server

Generate a separate set of credentials and certificates on the deployment host. Reuse the generated files on subsequent deployments. The MinIO server and initializer use its private Docker network; the browser uses the existing application HTTPS endpoint. MinIO's API and console have no public host-port mapping.

```sh
cd /opt/schach
python3 scripts/prepare-minio.py
dc() {
  docker compose --env-file .env --env-file .env.minio \
    -f compose.yaml -f compose.production.yaml \
    -f deploy/compose.livekit.yaml -f deploy/compose.minio.yaml "$@"
}
```

Use the same other Compose overlays as the actual deployment. Remove the LiveKit overlay from this example if the deployment has no LiveKit service.

The generated `.env.minio` and `deploy/secrets/minio-tls/` contain private values. They must stay on the server or in the operator's secret backup. The app trusts the generated CA certificate and connects to `https://minio:9000`. Renew the server certificate before its one-year expiry using the same private CA, and keep the CA key backed up privately. The root MinIO credential is only used by the server and initializer.

### Existing Connect media

1. Provision MinIO before stopping the app.

   ```sh
   dc up -d --build minio
   dc run --rm --no-deps minio-init
   ```

2. Stop the app and take a matched backup of PostgreSQL and the original `communication_media` volume. Verify that no filesystem multipart sessions remain open. Allow users to complete or cancel any outstanding uploads before the cutover, then stop the app again and repeat this check.

   ```sh
   dc stop app
   dc exec -T db psql -U schach -d schach_workspace -c "SELECT count(*) FROM communication_media_uploads WHERE backend='file' AND state='open';"
   ```

3. With writers stopped, copy legacy media files into MinIO. The initializer preserves each existing object key, verifies its SHA-256 and leaves the original media volume available for recovery.

   ```sh
   dc run --rm --no-deps minio-init copy-legacy
   dc run --rm --no-deps --entrypoint /app/media-inventory app
   ```

4. Start the app after the inventory succeeds. The new S3 adapter writes objects under company-specific paths and can still read the copied legacy flat paths.

   ```sh
   dc up -d --build
   curl -fsS https://work.schachengineers.com/api/health
   ```

Retain the original media volume until the new deployment and a paired database/MinIO restore are verified. Future backups must cover the MinIO volume, PostgreSQL and the other existing private storage volumes. See [paired backup/restore rehearsal](../OPERATIONS.md#paired-database-and-media-backuprestore-rehearsal).
