FROM node:24-slim
WORKDIR /app
COPY --chown=node:node package.json server.js ./
COPY --chown=node:node public ./public
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV HOST=0.0.0.0 PORT=3000 DB_PATH=/app/data/devdock.db
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node", "server.js"]
