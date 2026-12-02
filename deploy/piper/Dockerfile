# Piper's HTTP server with its voices baked in: `GET /voices` lists them, `POST /`
# with `{ "text": "...", "voice": "<id>" }` answers a WAV. The voices are the ones
# a persona may name (`voiceId`); add one here and rebuild. They are downloaded
# at build time, so the running container needs no network.
# The base image by digest (python:3.12-slim) and piper-tts by version: a rebuild
# gives the same server; bump both on purpose.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

RUN apt-get update \
  && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/* \
  && pip install --no-cache-dir "piper-tts[http]==1.8.0" \
  && useradd --system --uid 10001 --create-home piper

USER 10001
WORKDIR /voices
ENV HOME=/home/piper

RUN python -m piper.download_voices --download-dir /home/piper/voices \
  fr_FR-siwis-medium en_US-lessac-medium

EXPOSE 5000
CMD ["python", "-m", "piper.http_server", "--host", "0.0.0.0", "--port", "5000", \
  "--data-dir", "/home/piper/voices", "-m", "fr_FR-siwis-medium"]
