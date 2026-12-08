import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { CacheService } from '../../database/cache.service.js';
import { throwCatalogError } from '../catalog-errors.js';
import { CreateManufacturerDto } from './dto/create-manufacturer.dto.js';
import { UpdateManufacturerDto } from './dto/update-manufacturer.dto.js';

@Injectable()
export class ManufacturerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async create(dto: CreateManufacturerDto) {
    try {
      const created = await this.prisma.manufacturer.create({
        data: dto,
      });
      this.cache.invalidatePrefix('catalog:');
      return created;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Manufacturer',
        duplicateField: 'code',
      });
    }
  }

  async findAll() {
    return this.cache.getOrSet('catalog:manufacturers:all', 60_000, () =>
      this.prisma.manufacturer.findMany({
        relationLoadStrategy: 'join',
        include: {
          items: {
            include: {
              item: true,
            },
          },
        },
        orderBy: {
          name: 'asc',
        },
      }),
    );
  }

  async findOne(id: string) {
    const manufacturer = await this.prisma.manufacturer.findUnique({
      relationLoadStrategy: 'join',
      where: { id },
      include: {
        items: {
          include: {
            item: true,
          },
        },
      },
    });

    if (!manufacturer) {
      throw new NotFoundException('Manufacturer not found');
    }

    return manufacturer;
  }

  async update(id: string, dto: UpdateManufacturerDto) {
    await this.findOne(id);

    try {
      const updated = await this.prisma.manufacturer.update({
        where: { id },
        data: dto,
      });
      this.cache.invalidatePrefix('catalog:');
      return updated;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Manufacturer',
        duplicateField: 'code',
      });
    }
  }

  async remove(id: string) {
    await this.findOne(id);

    try {
      const removed = await this.prisma.manufacturer.update({
        where: { id },
        data: {
          isActive: false,
        },
      });
      this.cache.invalidatePrefix('catalog:');
      return removed;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Manufacturer',
      });
    }
  }
}
