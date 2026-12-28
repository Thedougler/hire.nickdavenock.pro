# syntax=docker/dockerfile:1
# hire.nickdavenock.pro. Thedougler/image-builds on Forgejo builds it (docs/services/image-automation.md in homelab-ops): the
# `smoke` stage is built first and nothing is pushed unless it passes; the pushed image is `final`.
#
#   build  runs the project's own `test` and `build` tasks, with the Node and Go that mise.toml pins: the site,
#          precompressed, embedded in the server.
#   final  distroless static, which has the CA certificates that HTTPS to GitHub and Context7 needs, plus one static
#          binary, run as a non-root user. Renovate updates its digest.
#   smoke  runs the binary's own smoke test (-smoke) inside the final image.

FROM docker.io/library/buildpack-deps:trixie@sha256:9ee2912b56201d736f585ef31f2ded84cd003b072c500d771d754d02c7f66dcc AS build
COPY --from=ghcr.io/jdx/mise:2026.12.20@sha256:9ca62459bad917fc9f84a46fd2fcd75bdc289c68ed64b043688b93eeb8821f72 /usr/local/bin/mise /usr/local/bin/mise
ENV CI=true MISE_YES=1 MISE_TRUSTED_CONFIG_PATHS=/src
WORKDIR /src
# The tools and packages are a layer of their own, rebuilt only when what pins them changes.
COPY mise.toml package.json package-lock.json ./
COPY server/go.mod server/go.sum server/
RUN mise run setup:deps
# So is the largest file's best compression, which takes minutes (scripts/precompress.mjs).
ENV BROTLI_QUALITY=11 PRECOMPRESSED=/precompressed
COPY scripts/precompress.mjs scripts/
RUN mkdir /precompressed && cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm /precompressed/ \
  && PRECOMPRESSED='' mise exec -- node scripts/precompress.mjs /precompressed
COPY . .
RUN mise run test && mise run build

# Context7: /googlecontainertools/distroless, "static-debian13 nonroot tag contents"
FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5 AS final
LABEL org.opencontainers.image.title="portfolio" \
      org.opencontainers.image.description="Nick Davenock's portfolio site, hire.nickdavenock.pro" \
      org.opencontainers.image.licenses="NONE"
COPY --from=build /src/server/portfolio /portfolio
USER 65532:65532
EXPOSE 8080 9090
ENTRYPOINT ["/portfolio"]

FROM final AS smoke
RUN ["/portfolio", "-smoke"]
