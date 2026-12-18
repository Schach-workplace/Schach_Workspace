#!/bin/sh
set -euo pipefail

case "$MINIO_BUCKET" in
  ''|*[!a-z0-9-]*) echo "Invalid MinIO bucket name" >&2; exit 1 ;;
esac

attempts=0
until mc alias set provision https://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null 2>&1; do
  attempts=$((attempts + 1))
  if [ "$attempts" -ge 60 ]; then
    echo "MinIO did not become reachable with valid TLS and credentials" >&2
    exit 1
  fi
  sleep 2
done

mc mb --ignore-existing "provision/$MINIO_BUCKET"

policy_name="schach-$MINIO_BUCKET"
cat > /tmp/media-policy.json <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetBucketLocation", "s3:GetBucketPolicy", "s3:ListBucket", "s3:ListBucketMultipartUploads"],
      "Resource": ["arn:aws:s3:::$MINIO_BUCKET"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"],
      "Resource": ["arn:aws:s3:::$MINIO_BUCKET/objects/*", "arn:aws:s3:::$MINIO_BUCKET/orphaned/*"]
    }
  ]
}
EOF
mc admin policy create provision "$policy_name" /tmp/media-policy.json
if ! mc admin user info provision "$MINIO_APP_ACCESS_KEY" >/dev/null 2>&1; then
  mc admin user add provision "$MINIO_APP_ACCESS_KEY" "$MINIO_APP_SECRET_KEY"
fi
if ! mc admin policy attach provision "$policy_name" --user "$MINIO_APP_ACCESS_KEY"; then
  # The initializer can also be rerun after the same policy was attached.
  mc admin user info --json provision "$MINIO_APP_ACCESS_KEY" | grep -F "$policy_name" >/dev/null
fi

mc alias set media https://minio:9000 "$MINIO_APP_ACCESS_KEY" "$MINIO_APP_SECRET_KEY" >/dev/null
mc ls "media/$MINIO_BUCKET" >/dev/null
echo "Private media bucket and application credentials are ready."

if [ "${1:-}" = copy-legacy ]; then
  # The app must be stopped and open multipart uploads resolved before copy.
  # The S3 adapter recognizes the legacy flat object layout.
  for source in /legacy-media/med_*; do
    [ -f "$source" ] || continue
    key="${source##*/}"
    echo "$key" | grep -Eq '^med_[a-f0-9]{32}$' || continue
    target="media/$MINIO_BUCKET/objects/$key"
    if ! stat_result="$(mc --json stat "$target" 2>&1)"; then
      # Treat only an explicit missing-object result as safe to create.
      if ! printf '%s\n' "$stat_result" | grep -Eq 'NoSuchKey|Object does not exist|The specified key does not exist'; then
        printf '%s\n' "$stat_result" >&2
        exit 1
      fi
      mc cp "$source" "$target"
    fi
    local_hash="$(sha256sum "$source" | cut -d ' ' -f 1)"
    remote_hash="$(mc cat "$target" | sha256sum | cut -d ' ' -f 1)"
    if [ "$local_hash" != "$remote_hash" ]; then
      echo "Legacy media checksum mismatch for $key" >&2
      exit 1
    fi
  done
  echo "Legacy media files copied and verified. Run the application inventory before starting the app."
fi
