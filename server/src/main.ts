
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module.js';
import 'dotenv/config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const rawCors = process.env.CORS_ORIGIN?.trim();
  const origin: boolean | string[] =
    !rawCors || rawCors === '*'
      ? true
      : rawCors
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);

  app.enableCors({
    origin: Array.isArray(origin) && origin.length === 0 ? true : origin,
    credentials: true,
  });

  await app.listen(Number(process.env.PORT) || 3000);
}

await bootstrap();
