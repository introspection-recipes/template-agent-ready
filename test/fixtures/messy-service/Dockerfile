FROM node:22-bookworm-slim AS build
ARG YQ_VERSION=latest
WORKDIR /app
COPY . .
RUN npm install

FROM debian
COPY --from=build /app /app
CMD ["node", "/app/src/index.js"]
