import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { CacheService } from '../../database/cache.service.js';
import { throwCatalogError } from '../catalog-errors.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';

@Injectable()
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  private readonly productRelations = {
    category: true,
    productType: true,
    defaultUom: true,
    suppliers: {
      include: {
        supplier: true,
      },
    },
    manufacturers: {
      include: {
        manufacturer: true,
      },
    },
  };

  private validateId(id: string, field = 'Product') {
    if (!id?.trim()) {
      throw new BadRequestException(`Invalid ${field} ID`);
    }
  }

  async create(dto: CreateProductDto) {
    const {
      supplierIds,
      supplierLinks,
      manufacturerIds,
      ...productData
    } = dto;

    const suppliers = supplierLinks?.length
      ? supplierLinks.map((link) => ({
          supplierId: String(link.supplierId),
          supplierProductCode: link.supplierProductCode,
        }))
      : supplierIds?.map((supplierId) => ({
          supplierId: String(supplierId),
          supplierProductCode: undefined,
        }));

    const manufacturers = manufacturerIds?.map((manufacturerId) => ({
      manufacturerId: String(manufacturerId),
    }));

    suppliers?.forEach((supplier) => {
      this.validateId(supplier.supplierId, 'Supplier');
    });

    manufacturers?.forEach((manufacturer) => {
      this.validateId(manufacturer.manufacturerId, 'Manufacturer');
    });

    try {
      const created = await this.prisma.item.create({
        data: {
          ...productData,
          suppliers: suppliers?.length
            ? {
                createMany: {
                  data: suppliers,
                },
              }
            : undefined,
          manufacturers: manufacturers?.length
            ? {
                createMany: {
                  data: manufacturers,
                },
              }
            : undefined,
        },
        include: this.productRelations,
      });
      this.cache.invalidatePrefixes('catalog:', 'inquiries:options:');
      return created;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Product',
        duplicateField: 'SKU or supplier product code',
      });
    }
  }

  async findAll() {
    return this.cache.getOrSet('catalog:products:all', 60_000, () =>
      this.prisma.item.findMany({
        relationLoadStrategy: 'join',
        include: this.productRelations,
        orderBy: {
          name: 'asc',
        },
      }),
    );
  }

  async findOne(id: string) {
    this.validateId(id);

    const product = await this.prisma.item.findUnique({
      relationLoadStrategy: 'join',
      where: { id },
      include: this.productRelations,
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return product;
  }

  async update(id: string, dto: UpdateProductDto) {
    this.validateId(id);
    await this.findOne(id);

    const {
      supplierIds,
      supplierLinks,
      manufacturerIds,
      ...productData
    } = dto;

    const suppliers =
      supplierLinks !== undefined
        ? supplierLinks.map((link) => ({
            supplierId: String(link.supplierId),
            supplierProductCode: link.supplierProductCode,
          }))
        : supplierIds?.map((supplierId) => ({
            supplierId: String(supplierId),
            supplierProductCode: undefined,
          }));

    const manufacturers = manufacturerIds?.map((manufacturerId) => ({
      manufacturerId: String(manufacturerId),
    }));

    suppliers?.forEach((supplier) => {
      this.validateId(supplier.supplierId, 'Supplier');
    });

    manufacturers?.forEach((manufacturer) => {
      this.validateId(manufacturer.manufacturerId, 'Manufacturer');
    });

    try {
      const updated = await this.prisma.item.update({
        where: { id },
        data: {
          ...productData,
          suppliers:
            suppliers !== undefined
              ? {
                  deleteMany: {},
                  ...(suppliers.length
                    ? {
                        createMany: {
                          data: suppliers,
                        },
                      }
                    : {}),
                }
              : undefined,
          manufacturers:
            manufacturerIds !== undefined
              ? {
                  deleteMany: {},
                  ...(manufacturers?.length
                    ? {
                        createMany: {
                          data: manufacturers,
                        },
                      }
                    : {}),
                }
              : undefined,
        },
        include: this.productRelations,
      });
      this.cache.invalidatePrefixes('catalog:', 'inquiries:options:');
      return updated;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Product',
        duplicateField: 'SKU or supplier product code',
      });
    }
  }

  async remove(id: string) {
    this.validateId(id);
    await this.findOne(id);

    const [inquiryRefs, poRefs, salesRefs, stockRefs] = await Promise.all([
      this.prisma.inquiryItem.count({ where: { productId: id } }),
      this.prisma.purchaseOrderItem.count({ where: { itemId: id } }),
      this.prisma.salesOrderItem.count({ where: { itemId: id } }),
      this.prisma.stock.count({ where: { itemId: id } }),
    ]);

    if (inquiryRefs + poRefs + salesRefs + stockRefs > 0) {
      throw new ConflictException(
        'Cannot delete product because it is used in existing inquiries, orders, or stock.',
      );
    }

    try {
      const removed = await this.prisma.item.delete({
        where: { id },
      });
      this.cache.invalidatePrefixes('catalog:', 'inquiries:options:');
      return removed;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Product',
        inUseMessage:
          'Cannot delete product because it is used in existing inquiries, orders, or stock.',
      });
    }
  }
}
