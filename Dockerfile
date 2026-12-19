FROM node:24-bookworm-slim
WORKDIR /app
COPY server.cjs .
COPY site ./site
COPY seed ./seed
ENV WISH_HOST=0.0.0.0 WISH_DATA=/data WISH_PROXY=1 PORT=8080
EXPOSE 8080
# 首次启动时把打包好的种子数据库放到数据盘（数据盘为空才拷贝，之后一直沿用盘上的数据）
CMD ["sh", "-c", "mkdir -p /data && if [ ! -f /data/wishes.sqlite ] && [ -f /app/seed/wishes.sqlite ]; then cp /app/seed/wishes.sqlite /data/wishes.sqlite; fi; exec node server.cjs"]
