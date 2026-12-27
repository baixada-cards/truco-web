# syntax=docker/dockerfile:1.7

FROM node:24.12.0-bookworm-slim AS dependencies

ARG SFW_VERSION=1.13.1
ARG SFW_SHA256=4dc46b626a7c5b81c0b54e1984ee53be5a628dbfb2f55ab14e9b04c8a134db6a

RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates curl git \
    && rm -rf /var/lib/apt/lists/* \
    && curl --fail --location --proto '=https' --tlsv1.2 \
      "https://github.com/SocketDev/sfw-free/releases/download/v${SFW_VERSION}/sfw-free-linux-x86_64" \
      --output /usr/local/bin/sfw \
    && echo "${SFW_SHA256}  /usr/local/bin/sfw" | sha256sum --check - \
    && chmod 0755 /usr/local/bin/sfw \
    && sfw npm install --global pnpm@10.26.2

WORKDIR /app
COPY . .
RUN sfw pnpm install --frozen-lockfile

# Independent of the UI build. Public charts never enter the runtime image.
FROM node:24.12.0-bookworm-slim AS practice
WORKDIR /pack
COPY package.json ./
COPY scripts/pack-practice.mjs scripts/
COPY src/lib/practice-pins.ts src/lib/practice-source.ts src/lib/practice-page.ts src/lib/learn.ts src/lib/study-link.ts src/lib/study-string.ts src/lib/study-data.ts src/lib/
ARG NEXT_PUBLIC_STUDY_MANIFEST_URL
RUN mkdir -p out/practice out/practice-grid && if [ -n "$NEXT_PUBLIC_STUDY_MANIFEST_URL" ]; then \
    node scripts/pack-practice.mjs "$NEXT_PUBLIC_STUDY_MANIFEST_URL" out; fi

# Optional, content-addressed Study release. Keep it outside public/ and
# the Next build context. An unconfigured build needs no solver download.
FROM node:24.12.0-bookworm-slim AS locks
WORKDIR /stage
COPY package.json ./
COPY scripts/stage-opening.mjs scripts/
COPY src/lib/opening-locks.ts src/lib/
ARG STUDY_OPENING_LOCKS_URL
ARG STUDY_OPENING_LOCKS_SHA256
RUN mkdir /release && if [ -n "$STUDY_OPENING_LOCKS_URL$STUDY_OPENING_LOCKS_SHA256" ]; then \
    node scripts/stage-opening.mjs "$STUDY_OPENING_LOCKS_URL" "$STUDY_OPENING_LOCKS_SHA256" /release; fi

FROM dependencies AS build
ARG NEXT_PUBLIC_SHOW_DEV_CONTROLS=false
ARG NEXT_PUBLIC_STUDY_LAB_LINKS=false
ARG NEXT_PUBLIC_STUDY_MANIFEST_URL
ARG NEXT_PUBLIC_VEGA_URL
ARG NEXT_PUBLIC_VEGA_SHA256

ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXT_PUBLIC_SHOW_DEV_CONTROLS=${NEXT_PUBLIC_SHOW_DEV_CONTROLS}
ENV NEXT_PUBLIC_STUDY_LAB_LINKS=${NEXT_PUBLIC_STUDY_LAB_LINKS}
ENV NEXT_PUBLIC_STUDY_MANIFEST_URL=${NEXT_PUBLIC_STUDY_MANIFEST_URL}

# The public Vega catalog and its digest are paired build inputs. Exercise
# both types of byte range before shipping a build with local play enabled.
RUN if [ -n "$NEXT_PUBLIC_VEGA_URL$NEXT_PUBLIC_VEGA_SHA256" ]; then \
      NODE_ENV=production node --input-type=module -e "import { warmPosition, openingPages } from './src/lib/vega/assets.ts'; await Promise.all([warmPosition([0,0],0), warmPosition([11,11],0), openingPages([0,0],0)])"; \
    fi
RUN pnpm build

FROM node:24.12.0-bookworm-slim AS runtime
ENV HOSTNAME=0.0.0.0
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=8080

WORKDIR /app
COPY --from=build --chown=node:node /app/public ./public
COPY --from=practice --chown=node:node /pack/out/practice ./public/practice
COPY --from=practice --chown=node:node /pack/out/practice-grid ./practice-grid
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static

COPY --from=locks /release /app/locks
ARG STUDY_OPENING_LOCKS_SHA256
ENV STUDY_OPENING_LOCKS_DIR=/app/locks
ENV STUDY_OPENING_LOCKS_SHA256=${STUDY_OPENING_LOCKS_SHA256}

USER node
EXPOSE 8080
CMD ["node", "server.js"]
