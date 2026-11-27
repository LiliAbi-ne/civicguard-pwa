# CivicGuard PWA — imagen del backend (Express + estáticos + API mock)
FROM node:22-alpine

ENV NODE_ENV=production
ENV PORT=8080

WORKDIR /app

# Solo dependencias de producción, con lockfile reproducible
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Código del proyecto (el servidor sirve el front estático desde la raíz)
COPY . .

# Volumen persistente para reports.json y subscriptions.json
RUN mkdir -p /app/server/data && chown -R node:node /app

USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(function(r){process.exit(r.ok?0:1)}).catch(function(){process.exit(1)})"

CMD ["node", "server/index.js"]
