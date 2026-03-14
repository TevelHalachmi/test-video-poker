# Build context must be the games/ parent directory for consistency
# Video Poker has its own local gdk-client.js copy in public/JS/
FROM nginx:alpine

# Copy game files from video-poker/public/
COPY video-poker/public/ /usr/share/nginx/html/

# Custom nginx config
COPY video-poker/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO /dev/null http://localhost/ || exit 1
