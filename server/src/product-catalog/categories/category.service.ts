import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { CacheService } from '../../database/cache.service.js';
import { throwCatalogError } from '../catalog-errors.js';
import { CreateCategoryDto } from './dto/create-category.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';

@Injectable()
export class CategoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  private async getCategoryById(id: string) {
    if (!id?.trim()) {
      throw new BadRequestException('Invalid category ID');
    }

    const category = await this.prisma.itemCategory.findUnique({
      where: { id },
    });

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    return category;
  }

  async create(dto: CreateCategoryDto) {
    let internalParentId: string | null = null;

    if (dto.parentId !== undefined && dto.parentId !== null) {
      const parent = await this.getCategoryById(dto.parentId);
      internalParentId = parent.id;
    }

    try {
      const created = await this.prisma.itemCategory.create({
        data: {
          code: dto.code,
          name: dto.name,
          description: dto.description,
          parentId: internalParentId,
        },
        include: {
          parent: true,
          children: true,
        },
      });
      this.cache.invalidatePrefix('catalog:');
      return created;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Category',
        duplicateField: 'code',
      });
    }
  }

  async findAll() {
    return this.cache.getOrSet('catalog:categories:all', 60_000, () =>
      this.prisma.itemCategory.findMany({
        relationLoadStrategy: 'join',
        include: {
          parent: true,
          children: true,
        },
        orderBy: {
          name: 'asc',
        },
      }),
    );
  }

  async findOne(id: string) {
    if (!id?.trim()) {
      throw new BadRequestException('Invalid category ID');
    }

    const category = await this.prisma.itemCategory.findUnique({
      relationLoadStrategy: 'join',
      where: { id },
      include: {
        parent: true,
        children: true,
      },
    });

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    return category;
  }

  async update(id: string, dto: UpdateCategoryDto) {
    const existing = await this.getCategoryById(id);

    const { parentId, ...otherFields } = dto;
    const data: Record<string, any> = { ...otherFields };

    if (parentId !== undefined) {
      if (parentId === null) {
        data.parentId = null;
      } else {
        if (parentId === id) {
          throw new BadRequestException('A category cannot be its own parent');
        }

        const parent = await this.getCategoryById(parentId);
        data.parentId = parent.id;
      }
    }

    try {
      const updated = await this.prisma.itemCategory.update({
        where: { id: existing.id },
        data,
        include: {
          parent: true,
          children: true,
        },
      });
      this.cache.invalidatePrefix('catalog:');
      return updated;
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Category',
        duplicateField: 'code',
      });
    }
  }

  async remove(id: string) {
    const existing = await this.getCategoryById(id);

    const [productCount, childCount] = await Promise.all([
      this.prisma.item.count({ where: { categoryId: existing.id } }),
      this.prisma.itemCategory.count({ where: { parentId: existing.id } }),
    ]);

    if (productCount > 0 || childCount > 0) {
      throw new ConflictException(
        'Cannot delete category because it is used by existing products or subcategories.',
      );
    }

    try {
      await this.prisma.itemCategory.delete({
        where: { id: existing.id },
      });
      this.cache.invalidatePrefix('catalog:');
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Category',
        inUseMessage:
          'Cannot delete category because it is used by existing products or subcategories.',
      });
    }

    return {
      message: 'Category deleted successfully',
      id: existing.id,
    };
  }
}
