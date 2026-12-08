import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { CacheService } from '../../database/cache.service.js';
import { throwCatalogError } from '../catalog-errors.js';
import { CreateProductTypeDto } from './dto/create-product-type.dto.js';
import { UpdateProductTypeDto } from './dto/update-product-type.dto.js';

@Injectable()
export class ProductTypeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async create(dto: CreateProductTypeDto) {
    try {
      const created = await this.prisma.productType.create({
        data: {
          name: dto.name,
        },
      });
      this.cache.invalidatePrefix('catalog:');
      return created;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Product type',
        duplicateField: 'name',
      });
    }
  }

  async findAll() {
    return this.cache.getOrSet('catalog:product-types:all', 60_000, () =>
      this.prisma.productType.findMany({
        orderBy: {
          name: 'asc',
        },
      }),
    );
  }

  async findOne(id: string) {
    const productType = await this.prisma.productType.findUnique({
      where: { id },
    });

    if (!productType) {
      throw new NotFoundException('Product type not found');
    }

    return productType;
  }

  async update(id: string, dto: UpdateProductTypeDto) {
    await this.findOne(id);

    try {
      const updated = await this.prisma.productType.update({
        where: { id },
        data: dto,
      });
      this.cache.invalidatePrefix('catalog:');
      return updated;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Product type',
        duplicateField: 'name',
      });
    }
  }

  async remove(id: string) {
    await this.findOne(id);

    const usedCount = await this.prisma.item.count({
      where: { productTypeId: id },
    });
    if (usedCount > 0) {
      throw new ConflictException(
        'Cannot delete product type because it is used by existing products.',
      );
    }

    try {
      const removed = await this.prisma.productType.delete({
        where: { id },
      });
      this.cache.invalidatePrefix('catalog:');
      return removed;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Product type',
        inUseMessage:
          'Cannot delete product type because it is used by existing products.',
      });
    }
  }
}
