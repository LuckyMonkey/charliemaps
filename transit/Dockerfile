FROM node:22-alpine AS web-build
WORKDIR /build/web
COPY web/package.json ./
RUN npm install --include=dev --ignore-scripts
COPY web/ ./
RUN npm run build

FROM node:22-alpine AS app
WORKDIR /app
ARG VCS_REF
LABEL org.opencontainers.image.source="https://github.com/LuckyMonkey/charliemaps" \
      org.opencontainers.image.version="0.5.0" \
      org.opencontainers.image.revision=$VCS_REF
ENV NODE_ENV=production
# Python only for the timetable refresh (tools/refresh-feed.py, run by the charliemaps-feed CronJob).
RUN apk add --no-cache python3 tzdata
COPY api/package.json ./
RUN npm install --include=dev --ignore-scripts
COPY api/ ./
COPY --from=web-build /build/web/dist ./web/dist
COPY web/src/landmarks.json ./web/src/landmarks.json
COPY tools/build-network-data.py tools/build-schedule.py tools/build-stations.py tools/build-fares.py tools/station-specials.json tools/refresh-feed.py ./tools/
USER node
EXPOSE 4100
CMD ["npm", "start"]
