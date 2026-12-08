
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import compression from 'compression';
import { AppModule } from './app.module.js';

const SLOW_REQUEST_MS = 1000;

async function bootstrap() {
  const missing = ['DATABASE_URL', 'JWT_SECRET'].filter((name) => !process.env[name]);
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  const app = await NestFactory.create(AppModule);
  const logger = new Logger('HttpTiming');

  app.use(compression());
  app.use((req: any, res: any, next: () => void) => {
    const start = performance.now();
    const originalEnd = res.end;
    res.end = function (...args: any[]) {
      const durationMs = Math.round(performance.now() - start);
      if (!res.headersSent) {
        res.setHeader('Server-Timing', `app;dur=${durationMs}`);
      }
      if (durationMs >= SLOW_REQUEST_MS) {
        logger.warn(`${req.method} ${req.originalUrl || req.url} ${res.statusCode} ${durationMs}ms`);
      }
      return originalEnd.apply(this, args);
    };
    next();
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (corsOrigins.includes('*')) {
    throw new Error('CORS_ORIGIN must contain explicit frontend origins; wildcard origins are not allowed.');
  }
  app.enableCors({ origin: corsOrigins, credentials: true });

  await app.listen(Number(process.env.PORT) || 3000);
}

await bootstrap();
