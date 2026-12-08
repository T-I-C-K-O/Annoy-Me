import { buildApp } from "./app.js";
import { loadDotEnv } from "./config.js";

loadDotEnv();

const app = await buildApp({ startBackground: true });
const { config } = app.kairo;

try {
  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    `Kairo API ready on http://${config.host}:${config.port}/api (connectors: ${config.mock ? "mock" : "real"}, parser: ${app.kairo.parser.mode})`,
  );
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    app.close().finally(() => process.exit(0));
  });
}
