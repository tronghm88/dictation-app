import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { ConfigError, loadConfig } from './common/config/config';

async function bootstrap(): Promise<void> {
  // Fail fast before Nest starts; the error lists variable names only, never values.
  let port: number;
  try {
    port = loadConfig(process.env).port;
  } catch (err) {
    if (err instanceof ConfigError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }
  const app = await NestFactory.create(AppModule, { bodyParser: false, bufferLogs: true });
  configureApp(app);
  app.enableShutdownHooks();
  await app.listen(port);
}

void bootstrap();
