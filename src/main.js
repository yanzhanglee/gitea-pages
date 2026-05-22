import { loadConfig } from "./config.js";
import { logger } from "./logger.js";
import { Publisher } from "./publisher.js";
import { createServer } from "./server.js";
import { SiteRegistry } from "./site-registry.js";

async function main() {
  const config = await loadConfig();
  const registry = await SiteRegistry.load(config.siteDbPath, config.sites);
  const publisher = new Publisher(config);
  await publisher.init();

  const server = createServer(config, registry, publisher);
  server.listen(config.listen.port, config.listen.host, () => {
    logger.info("egit pages started", {
      host: config.listen.host,
      port: config.listen.port,
      externalBaseUrl: config.externalBaseUrl,
      sites: registry.list().length
    });
  });

  process.on("SIGTERM", () => {
    logger.info("received SIGTERM, shutting down");
    server.close(() => process.exit(0));
  });
}

main().catch((error) => {
  logger.error("startup failed", { error: error.stack || error.message });
  process.exit(1);
});
