# Piper's HTTP server with its voices baked in: `GET /voices` lists them, `POST /`
# with `{ "text": "...", "voice": "<id>" }` answers a WAV. The voices are the ones
# a persona may name (`voiceId`); add one here and rebuild. They are downloaded
# at build time, so the running container needs no network.
FROM python:3.12-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/* \
  && pip install --no-cache-dir "piper-tts[http]" \
  && useradd --system --uid 10001 --create-home piper

USER 10001
WORKDIR /voices
ENV HOME=/home/piper

RUN python -m piper.download_voices --download-dir /home/piper/voices \
  fr_FR-siwis-medium en_US-lessac-medium

EXPOSE 5000
CMD ["python", "-m", "piper.http_server", "--host", "0.0.0.0", "--port", "5000", \
  "--data-dir", "/home/piper/voices", "-m", "fr_FR-siwis-medium"]
