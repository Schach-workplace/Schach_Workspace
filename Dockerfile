FROM node:24-alpine AS web
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY shared/ /src/shared/
RUN npm run build

FROM golang:1.27-alpine AS api
RUN apk add --no-cache gcc musl-dev
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
ARG WORKSPACE_BUILD_REVISION=
RUN CGO_ENABLED=1 go build -trimpath -ldflags="-s -w -X main.buildRevision=${WORKSPACE_BUILD_REVISION}" -o /out/workspace ./cmd/server && CGO_ENABLED=1 go build -trimpath -ldflags="-s -w" -o /out/migrate ./cmd/migrate && CGO_ENABLED=1 go build -trimpath -ldflags="-s -w" -o /out/media-inventory ./cmd/media-inventory

FROM alpine:3 AS runtime
# ffmpeg and ffprobe cut a call recording at a consent withdrawal (T044).
RUN apk add --no-cache ca-certificates tzdata ffmpeg && addgroup -S workspace && adduser -S -G workspace workspace
RUN mkdir -p /app/media /app/intakes /app/reports /app/recording-staging /app/minutes-spool && chown -R workspace:workspace /app && chmod 700 /app/media /app/intakes /app/reports /app/minutes-spool
# Written by the egress service (another user), read and emptied by the app.
RUN chmod 777 /app/recording-staging
WORKDIR /app
COPY --from=api /out/workspace /app/workspace
COPY --from=api /out/migrate /app/migrate
COPY --from=api /out/media-inventory /app/media-inventory
COPY --from=web /src/frontend/dist /app/web
# Vite copies public files with their source permissions, including root-only sw.js.
RUN chmod -R a+rX /app/web
USER workspace
EXPOSE 8080
ENTRYPOINT ["/app/workspace"]
CMD ["--addr", ":8080", "--frontend", "/app/web"]

FROM python:3.14.7-slim-trixie@sha256:51dafde81dbdb6ebde285137a295cf18a47ca95234fe388a343719cb97305b3d AS speech-base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg libgomp1 socat tzdata wget && rm -rf /var/lib/apt/lists/*
RUN pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: \
    faster-whisper==1.2.1 av==18.1.1 ctranslate2==4.8.2 huggingface-hub==2.2.0

FROM speech-base AS intelligence
# Keep the existing musl-linked Go binary and the application's volume UID/GID.
COPY --from=runtime /lib/ld-musl-*.so.1 /lib/
COPY --from=runtime /app /app
COPY --chmod=0644 backend/tools/whisper_transcribe.py /app/tools/whisper_transcribe.py
RUN chmod 0755 /app/tools && install -d -m 0700 -o 100 -g 101 /app/intelligence-scratch /home/workspace && chmod 0777 /app/recording-staging
ENV HOME=/home/workspace
WORKDIR /app
USER 100:101
EXPOSE 8080
ENTRYPOINT ["/app/workspace"]
CMD ["--addr", ":8080", "--frontend", "/app/web"]

# The speech service of the meeting minutes (docs/deploy/SPEECH_SERVICE.md). The same Python and the same
# packages as `intelligence`, without the Go server and the website. It loads the model once.
FROM speech-base AS speech
COPY --chmod=0644 backend/tools/whisper_transcribe.py backend/tools/speech_server.py backend/tools/speech_indian.py /app/tools/
# The copy gives its mode to the new folder too, and nobody can open a folder with 0644.
RUN chmod 0755 /app /app/tools
# MALLOC_MMAP_THRESHOLD_: large blocks go back to the computer as soon as they are free. The turbo model then needs
# 1.0 GB in place of 1.9 GB, and is about a fifth slower (docs/meeting-minutes/MODEL.md).
ENV HOME=/tmp PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MALLOC_MMAP_THRESHOLD_=1048576
WORKDIR /app/tools
# Not root. The same UID/GID as the app, so that the model folder of the app can be read as it is.
USER 100:101
EXPOSE 8090
ENTRYPOINT ["/usr/local/bin/python3", "/app/tools/speech_server.py"]
CMD ["--model", "/speech/model", "--listen", "0.0.0.0:8090"]

FROM runtime AS standard
