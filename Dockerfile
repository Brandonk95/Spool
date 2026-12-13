# Spool — self-contained image: Node app + CUPS (printing) + SANE/airscan (scanning)
# + LibreOffice (so Word/Excel/PowerPoint files can be printed).
#
#   docker build -t spool .
#   docker build --build-arg WITH_OFFICE=false -t spool .   # ~400 MB smaller, no Office files
FROM node:20-bookworm-slim

ARG WITH_OFFICE=true
ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      cups cups-client cups-filters cups-ipp-utils poppler-utils \
      sane-utils sane-airscan \
      iputils-ping tini ca-certificates \
      fonts-dejavu-core fonts-liberation2 \
 && if [ "$WITH_OFFICE" = "true" ]; then \
      apt-get install -y --no-install-recommends \
        libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui; \
    fi \
 && rm -rf /var/lib/apt/lists/*

# CUPS config: listen only on the local socket inside the container (so it never clashes
# with a CUPS server on the host when using host networking). Kept as a template and copied
# into /etc/cups on first start, so a mounted /etc/cups volume keeps your print queues.
COPY docker/cupsd.conf /etc/cups/cupsd.conf
RUN cp -a /etc/cups /etc/cups.default \
 && mkdir -p /etc/sane.d/airscan.d

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js changelog.json ./
COPY public ./public
COPY demo ./demo
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/entrypoint.sh && chmod +x /usr/local/bin/entrypoint.sh

ENV NODE_ENV=production \
    PORT=3003 \
    DATA_DIR=/data \
    SCAN_DIR=/scans \
    UPLOAD_DIR=/tmp/spool-uploads \
    AIRSCAN_CONF=/data/airscan.conf

VOLUME ["/data", "/scans", "/etc/cups"]
EXPOSE 3003

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3003)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "-g", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "server.js"]
