# MinIO Community is source-only. Use the latest tagged upstream security release.
FROM golang:1.26-alpine AS build
RUN CGO_ENABLED=0 go install -trimpath github.com/minio/minio@RELEASE.2025-10-15T17-29-55Z
RUN CGO_ENABLED=0 go install -trimpath github.com/minio/mc@RELEASE.2025-08-13T08-35-41Z

FROM alpine:3
RUN apk add --no-cache ca-certificates
COPY --from=build /go/bin/minio /usr/local/bin/minio
COPY --from=build /go/bin/mc /usr/local/bin/mc
EXPOSE 9000
ENTRYPOINT ["minio"]
