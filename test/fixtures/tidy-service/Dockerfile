FROM node:24-slim AS build
ARG PNPM_VERSION=10.0.0
WORKDIR /app
COPY . .
RUN npm install -g pnpm@${PNPM_VERSION} && pnpm install --frozen-lockfile --prod

FROM gcr.io/distroless/nodejs24-debian13:nonroot
COPY --from=build /app /app
USER 65532
CMD ["/app/src/index.js"]
