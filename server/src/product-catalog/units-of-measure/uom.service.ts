import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { CacheService } from '../../database/cache.service.js';
import { throwCatalogError } from '../catalog-errors.js';
import { CreateUomDto } from './dto/create-uom.dto.js';
import { UpdateUomDto } from './dto/update-uom.dto.js';

@Injectable()
export class UomService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  private validateId(id: string) {
    if (!id?.trim()) {
      throw new BadRequestException('Invalid Unit of Measure ID');
    }
  }

  async create(dto: CreateUomDto) {
    try {
      const created = await this.prisma.unitOfMeasure.create({
        data: {
          code: dto.code,
          description: dto.description,
        },
      });
      this.cache.invalidatePrefix('catalog:');
      return created;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Unit of measure',
        duplicateField: 'code',
      });
    }
  }

  async findAll() {
    return this.cache.getOrSet('catalog:uoms:all', 60_000, () =>
      this.prisma.unitOfMeasure.findMany({
        orderBy: {
          code: 'asc',
        },
      }),
    );
  }

  async findOne(id: string) {
    this.validateId(id);

    const uom = await this.prisma.unitOfMeasure.findUnique({
      where: { id },
    });

    if (!uom) {
      throw new NotFoundException('Unit of measure not found');
    }

    return uom;
  }

  async update(id: string, dto: UpdateUomDto) {
    this.validateId(id);
    await this.findOne(id);

    try {
      const updated = await this.prisma.unitOfMeasure.update({
        where: { id },
        data: dto,
      });
      this.cache.invalidatePrefix('catalog:');
      return updated;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Unit of measure',
        duplicateField: 'code',
      });
    }
  }

  async remove(id: string) {
    this.validateId(id);
    const existing = await this.findOne(id);

    const usedCount = await this.prisma.item.count({
      where: {
        OR: [
          { defaultUomId: id },
          { uom: { equals: existing.code, mode: 'insensitive' } },
        ],
      },
    });
    if (usedCount > 0) {
      throw new ConflictException(
        'Cannot delete unit of measure because it is used by existing products.',
      );
    }

    try {
      const removed = await this.prisma.unitOfMeasure.delete({
        where: { id },
      });
      this.cache.invalidatePrefix('catalog:');
      return removed;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Unit of measure',
        inUseMessage:
          'Cannot delete unit of measure because it is used by existing products.',
      });
    }
  }
}
