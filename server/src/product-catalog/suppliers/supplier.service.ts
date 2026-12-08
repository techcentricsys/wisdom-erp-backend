import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { CacheService } from '../../database/cache.service.js';
import { throwCatalogError } from '../catalog-errors.js';
import { CreateSupplierDto } from './dto/create-supplier.dto.js';
import { UpdateSupplierDto } from './dto/update-supplier.dto.js';

@Injectable()
export class SupplierService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  private validateId(id: string) {
    if (!id?.trim()) {
      throw new BadRequestException('Invalid Supplier ID');
    }
  }

  async create(dto: CreateSupplierDto) {
    try {
      const created = await this.prisma.supplier.create({
        data: dto,
      });
      this.cache.invalidatePrefixes('catalog:', 'inquiries:options:');
      return created;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Supplier',
        duplicateField: 'code',
      });
    }
  }

  async findAll() {
    return this.cache.getOrSet('catalog:suppliers:all', 60_000, () =>
      this.prisma.supplier.findMany({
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
    this.validateId(id);

    const supplier = await this.prisma.supplier.findUnique({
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

    if (!supplier) {
      throw new NotFoundException('Supplier not found');
    }

    return supplier;
  }

  async update(id: string, dto: UpdateSupplierDto) {
    this.validateId(id);
    await this.findOne(id);

    try {
      const updated = await this.prisma.supplier.update({
        where: { id },
        data: dto,
      });
      this.cache.invalidatePrefixes('catalog:', 'inquiries:options:');
      return updated;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Supplier',
        duplicateField: 'code',
      });
    }
  }

  async remove(id: string) {
    this.validateId(id);
    await this.findOne(id);

    try {
      const removed = await this.prisma.supplier.update({
        where: { id },
        data: {
          isActive: false,
        },
      });
      this.cache.invalidatePrefixes('catalog:', 'inquiries:options:');
      return removed;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Supplier',
      });
    }
  }
}
