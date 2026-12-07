import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { throwCatalogError } from '../catalog-errors.js';
import { CreateManufacturerDto } from './dto/create-manufacturer.dto.js';
import { UpdateManufacturerDto } from './dto/update-manufacturer.dto.js';

@Injectable()
export class ManufacturerService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateManufacturerDto) {
    try {
      return await this.prisma.manufacturer.create({
        data: dto,
      });
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Manufacturer',
        duplicateField: 'code',
      });
    }
  }

  async findAll() {
    return this.prisma.manufacturer.findMany({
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
    const manufacturer = await this.prisma.manufacturer.findUnique({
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
      return await this.prisma.manufacturer.update({
        where: { id },
        data: dto,
      });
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
      return await this.prisma.manufacturer.update({
        where: { id },
        data: {
          isActive: false,
        },
      });
    } catch (error) {
      throwCatalogError(error, {
        entity: 'Manufacturer',
      });
    }
  }
}
