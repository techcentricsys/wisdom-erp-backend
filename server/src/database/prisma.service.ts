import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      transactionOptions: {
        maxWait: 15_000,
        timeout: 20_000,
      },
    });
  }

  async onModuleInit() {
    const delays = [2000, 4000, 6000, 8000, 0];
    for (let attempt = 0; attempt < delays.length; attempt++) {
      try {
        await this.$connect();
        return;
      } catch (error) {
        const delay = delays[attempt];
        if (delay === 0) throw error;
        this.logger.warn(
          `Database connection attempt ${attempt + 1}/${delays.length} failed; retrying in ${delay}ms...`,
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
