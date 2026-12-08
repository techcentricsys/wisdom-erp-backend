import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { CacheService } from '../database/cache.service.js';
import {
  Action,
  BaseRole,
  normalizeCell,
  seedPermissions,
  SYSTEM_ROLE_IDS,
} from '../access/access-model.js';

const PERM_TTL_MS = 60_000;

@Injectable()
export class ShipmentsAccess {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  resolveBaseRole(user: any): BaseRole {
    if (user?.baseRole === 'Super Admin') return 'Super Admin';
    const roles: any[] = user?.userRoles ?? [];
    if (
      roles.some(
        (ur) =>
          ur?.roleId === SYSTEM_ROLE_IDS['Super Admin'] ||
          ['ADMIN', 'SUPER ADMIN'].includes(
            String(ur?.role?.name ?? '').trim().toUpperCase(),
          ),
      )
    ) {
      return 'Super Admin';
    }
    if (
      user?.baseRole === 'Local Admin' ||
      roles.some((ur) => ur?.role?.baseRole === 'Local Admin')
    ) {
      return 'Local Admin';
    }
    return 'Local User';
  }

  async assertScreenPermission(
    user: any,
    screenLabel: string,
    action: Action,
  ): Promise<void> {
    const baseRole = this.resolveBaseRole(user);
    if (baseRole === 'Super Admin') return;

    const roleId =
      user?.userRoles?.[0]?.roleId ?? SYSTEM_ROLE_IDS[baseRole];

    const row = await this.cache.getOrSet(
      `perm:cell:${roleId}:${screenLabel}`,
      PERM_TTL_MS,
      () =>
        this.prisma.roleScreenPermission.findUnique({
          where: {
            roleId_screenLabel: { roleId, screenLabel },
          },
        }),
    );

    const rawCell = row
      ? {
          access: row.canAccess,
          view: row.canView,
          create: row.canCreate,
          edit: row.canEdit,
          delete: row.canDelete,
        }
      : seedPermissions(baseRole)[screenLabel];

    const cell = normalizeCell(rawCell, screenLabel, baseRole);
    if (!cell.access || !cell[action]) {
      throw new ForbiddenException(
        `Access denied: missing '${action}' permission for ${screenLabel}.`,
      );
    }
  }

  async resolveScopeUserIds(user: any): Promise<string[] | null> {
    const baseRole = this.resolveBaseRole(user);
    if (baseRole === 'Super Admin') return null;
    if (baseRole === 'Local User') return [user.id];

    return this.cache.getOrSet(`scope:team:${user.id}`, PERM_TTL_MS, async () => {
      const allUsers = await this.prisma.user.findMany({
        select: { id: true, managerId: true },
      });

      const team = new Set<string>([user.id]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const u of allUsers) {
          if (u.managerId && team.has(u.managerId) && !team.has(u.id)) {
            team.add(u.id);
            changed = true;
          }
        }
      }

      return Array.from(team);
    });
  }

  async resolveEffectiveOwner(
    indentNo: string,
    fallbackCreatedBy?: string | null,
  ): Promise<string | null> {
    const indent = await this.prisma.indent.findUnique({
      where: { no: indentNo },
      select: { createdBy: true },
    });
    return indent?.createdBy ?? fallbackCreatedBy ?? null;
  }

  async assertRecordOwnership(
    user: any,
    indentNo: string,
    fallbackCreatedBy?: string | null,
  ): Promise<void> {
    const scopeIds = await this.resolveScopeUserIds(user);
    if (scopeIds === null) return;
    const ownerId = await this.resolveEffectiveOwner(
      indentNo,
      fallbackCreatedBy,
    );
    if (!ownerId || !scopeIds.includes(ownerId)) {
      throw new ForbiddenException(
        'You do not have access to this shipment record.',
      );
    }
  }
}
