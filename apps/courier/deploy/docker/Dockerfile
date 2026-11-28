# Build from the repository root:
#   docker build -f apps/courier/deploy/docker/Dockerfile -t antre-courier .
FROM rust:1-bookworm AS build
WORKDIR /src
COPY . .
RUN cargo build --release --locked -p antre-courier

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --no-create-home --shell /usr/sbin/nologin courier
COPY --from=build /src/target/release/antre-courier /usr/local/bin/antre-courier
USER courier
ENV COURIER_BIND=0.0.0.0 COURIER_PORT=8090
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=3s CMD ["/bin/sh", "-c", "exec 3<>/dev/tcp/127.0.0.1/8090"]
ENTRYPOINT ["/usr/local/bin/antre-courier"]
