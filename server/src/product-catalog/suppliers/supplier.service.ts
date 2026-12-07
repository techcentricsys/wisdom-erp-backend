import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { throwCatalogError } from '../catalog-errors.js';
import { CreateSupplierDto } from './dto/create-supplier.dto.js';
import { UpdateSupplierDto } from './dto/update-supplier.dto.js';

@Injectable()
export class SupplierService {
  constructor(private readonly prisma: PrismaService) {}

  private validateId(id: string) {
    if (!id?.trim()) {
      throw new BadRequestException('Invalid Supplier ID');
    }
  }

  async create(dto: CreateSupplierDto) {
    try {
      return await this.prisma.supplier.create({
        data: dto,
      });
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Supplier',
        duplicateField: 'code',
      });
    }
  }

  async findAll() {
    return this.prisma.supplier.findMany({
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
    });
  }

  async findOne(id: string) {
    this.validateId(id);

    const supplier = await this.prisma.supplier.findUnique({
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
      return await this.prisma.supplier.update({
        where: { id },
        data: dto,
      });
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
      return await this.prisma.supplier.update({
        where: { id },
        data: {
          isActive: false,
        },
      });
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Supplier',
      });
    }
  }
}
