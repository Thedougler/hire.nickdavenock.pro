# syntax=docker/dockerfile:1
# hire.nickdavenock.pro. Built by homelab-ops' shared image workflow (.github/workflows/image.yml): the `smoke` stage
# is built first and nothing is pushed unless it passes; the pushed image is `final`.
#
#   web    installs, unit-tests and builds the Astro site, then precompresses it.
#   server unit-tests the Go server and builds it with the site embedded.
#   final  a scratch image holding one static binary, run as a non-root user.
#   smoke  runs the binary's own -smoke check inside the final image.

FROM docker.io/library/node:26.15.1-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm test && npm run build

FROM docker.io/library/golang:1.27.5-bookworm AS server
WORKDIR /src/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
COPY --from=web /src/dist ./dist
RUN go vet ./... && go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/portfolio .

FROM scratch AS final
LABEL org.opencontainers.image.title="portfolio" \
      org.opencontainers.image.description="Nick Davenock's portfolio site, hire.nickdavenock.pro" \
      org.opencontainers.image.licenses="NONE"
COPY --from=server /out/portfolio /portfolio
USER 65532:65532
EXPOSE 8080 9090
ENTRYPOINT ["/portfolio"]

FROM final AS smoke
RUN ["/portfolio", "-smoke"]
