import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';

const DEFAULT_CATEGORIES = [
  { code: 'CAT-API', name: 'API', description: 'Active Pharmaceutical Ingredients' },
  { code: 'CAT-EXC', name: 'Excipient', description: 'Pharmaceutical Excipients' },
  { code: 'CAT-CHM', name: 'Chemical', description: 'Industrial & Specialty Chemicals' },
  { code: 'CAT-PKG', name: 'Packaging', description: 'Packaging Materials' },
];

const DEFAULT_PRODUCT_TYPES = [
  { name: 'ANY' },
  { name: 'Oral' },
  { name: 'Injectable' },
  { name: 'Topical' },
];

const DEFAULT_UNITS = [
  { code: 'KG', description: 'Kilogram' },
  { code: 'MT', description: 'Metric Ton' },
  { code: 'LTR', description: 'Litre' },
  { code: 'PCS', description: 'Pieces' },
  { code: 'GRAM', description: 'Gram' },
  { code: 'EA', description: 'Each' },
];

@Injectable()
export class ProductCatalogSeedService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    const [categoryCount, typeCount, unitCount] = await Promise.all([
      this.prisma.itemCategory.count(),
      this.prisma.productType.count(),
      this.prisma.unitOfMeasure.count(),
    ]);

    const tasks: Promise<unknown>[] = [];

    if (categoryCount === 0) {
      tasks.push(
        this.prisma.itemCategory.createMany({
          data: DEFAULT_CATEGORIES,
          skipDuplicates: true,
        }),
      );
    }

    if (typeCount === 0) {
      tasks.push(
        this.prisma.productType.createMany({
          data: DEFAULT_PRODUCT_TYPES,
          skipDuplicates: true,
        }),
      );
    }

    if (unitCount === 0) {
      tasks.push(
        this.prisma.unitOfMeasure.createMany({
          data: DEFAULT_UNITS,
          skipDuplicates: true,
        }),
      );
    }

    if (tasks.length) {
      await Promise.all(tasks);
    }
  }
}
