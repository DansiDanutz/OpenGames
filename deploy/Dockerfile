# The match server only. Build from the top folder: docker build -f deploy/Dockerfile -t opengames-server .
FROM node:26-alpine
WORKDIR /srv
RUN npm install -g pnpm@10.32.1
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile --ignore-scripts
COPY LICENSE library.lock.json ./
COPY app ./app
COPY games ./games
COPY kit ./kit
COPY lang ./lang
COPY live ./live
COPY server ./server
COPY web ./web
RUN mkdir /data && chown node:node /data
USER node
ENV HOST=0.0.0.0 PORT=4310 DATA_DIR=/data STUN_PORT=3478 TRUST_PROXY=1
VOLUME /data
# Traefik lets nobody in before the first check passes, so a server that has just started is asked every second. Needs Docker 25.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=1s CMD wget -qO- http://127.0.0.1:4310/health || exit 1
CMD ["node", "server/main.js"]
