import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

export interface CatalogErrorContext {
  entity: string;
  duplicateField?: string;
  inUseMessage?: string;
}

export function throwCatalogError(
  error: unknown,
  context: CatalogErrorContext,
): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      const target = error.meta?.target;
      const fields = Array.isArray(target)
        ? target.map(String).join(', ')
        : context.duplicateField;
      const suffix = fields ? ` with this ${fields}` : '';
      throw new ConflictException(
        `${context.entity}${suffix} already exists.`,
      );
    }

    if (error.code === 'P2003') {
      if (context.inUseMessage) {
        throw new ConflictException(context.inUseMessage);
      }
      throw new BadRequestException(
        `One or more referenced records for ${context.entity.toLowerCase()} were not found.`,
      );
    }

    if (error.code === 'P2025') {
      throw new NotFoundException(`${context.entity} not found.`);
    }
  }

  throw error;
}
