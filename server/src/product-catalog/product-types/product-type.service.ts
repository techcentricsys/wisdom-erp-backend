import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { throwCatalogError } from '../catalog-errors.js';
import { CreateProductTypeDto } from './dto/create-product-type.dto.js';
import { UpdateProductTypeDto } from './dto/update-product-type.dto.js';

@Injectable()
export class ProductTypeService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateProductTypeDto) {
    try {
      return await this.prisma.productType.create({
        data: {
          name: dto.name,
        },
      });
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Product type',
        duplicateField: 'name',
      });
    }
  }

  async findAll() {
    return this.prisma.productType.findMany({
      orderBy: {
        name: 'asc',
      },
    });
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
      return await this.prisma.productType.update({
        where: { id },
        data: dto,
      });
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
      return await this.prisma.productType.delete({
        where: { id },
      });
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Product type',
        inUseMessage:
          'Cannot delete product type because it is used by existing products.',
      });
    }
  }
}
