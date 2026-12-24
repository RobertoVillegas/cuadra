FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends clang lld curl ca-certificates git && rm -rf /var/lib/apt/lists/*
ENV BLOOD_VERSION=0.0.21
RUN set -eu; \
  case "$(uname -m)" in \
    aarch64) host=linux-arm64 sum=6b64e1616218c160e4d42788cf559bff881f454b457e60e7df96f60ffa298870 ;; \
    x86_64) host=linux-x86_64 sum=d04da5052614a835d88a8b8f8e6a49d1a0351bdb8d20b0428f71d397247ab53c ;; \
  esac; \
  curl -fsSL -o /tmp/blood.tar.gz "https://github.com/anomalyco/blood/releases/download/v$BLOOD_VERSION/blood-$BLOOD_VERSION-$host.tar.gz"; \
  echo "$sum  /tmp/blood.tar.gz" | sha256sum -c -; \
  mkdir /opt/blood && tar -xzf /tmp/blood.tar.gz -C /opt/blood && rm /tmp/blood.tar.gz; \
  ln -s /opt/blood/blood /usr/local/bin/blood
# Deja el paquete xml en caché para compilar después sin red.
WORKDIR /cache
COPY package.blood package.lock ./
RUN blood pkg fetch
WORKDIR /engine
