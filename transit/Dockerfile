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
      org.opencontainers.image.version="0.4.1" \
      org.opencontainers.image.revision=$VCS_REF
ENV NODE_ENV=production
COPY api/package.json ./
RUN npm install --include=dev --ignore-scripts
COPY api/ ./
COPY --from=web-build /build/web/dist ./web/dist
USER node
EXPOSE 4100
CMD ["npm", "start"]
