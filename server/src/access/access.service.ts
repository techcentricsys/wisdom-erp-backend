import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../database/prisma.service.js';
import { CacheService } from '../database/cache.service.js';
import {
  ALL_SCREENS, BASE_ROLES, BaseRole, CUSTOM_BASE_ROLES, SYSTEM_ROLE_IDS, ACTIONS,
  Matrix, normalizePermissions, seedPermissions,
} from './access-model.js';

const MAX_FAILS = 5;
const LOCK_MS = 60_000;
const ROLE_NAME_MAX = 40;
const ACCESS_TTL_MS = 60_000;
const USER_TTL_MS = 30_000;
const cap = (s: string) => s.trim().replace(/\s+/g, ' ');

@Injectable()
export class AccessService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly cache: CacheService,
  ) {}

  private invalidateAuthAndAccess() {
    this.cache.invalidatePrefixes('auth:', 'access:', 'perm:', 'scope:');
  }

  /* ---------- start-up seed: 3 system roles + permissions ---------- */
  async onModuleInit() {
    const systemRoleIds = BASE_ROLES.map((base) => SYSTEM_ROLE_IDS[base]);
    const [existingRoles, existingPerms, adminRoles] = await Promise.all([
      this.prisma.role.findMany({ where: { id: { in: systemRoleIds } }, select: { id: true, isSystem: true, baseRole: true } }),
      this.prisma.roleScreenPermission.findMany({
        where: { roleId: { in: systemRoleIds } },
        select: { roleId: true, screenLabel: true },
      }),
      this.prisma.role.findMany({
        where: { name: { in: ['ADMIN', 'Super Admin'] } },
        select: { id: true, baseRole: true },
      }),
    ]);

    const roleById = new Map(existingRoles.map((r) => [r.id, r]));
    await Promise.all(
      BASE_ROLES.map((base) => {
        const id = SYSTEM_ROLE_IDS[base];
        const found = roleById.get(id);
        if (!found) {
          return this.prisma.role.create({
            data: { id, name: base, description: `${base} (system role)`, baseRole: base, isSystem: true },
          });
        }
        if (!found.isSystem || found.baseRole !== base) {
          return this.prisma.role.update({
            where: { id },
            data: { isSystem: true, baseRole: base },
          });
        }
        return Promise.resolve();
      }),
    );

    const existingSet = new Set(existingPerms.map((p) => `${p.roleId}::${p.screenLabel}`));
    const missingPerms: Array<{
      roleId: string;
      screenLabel: string;
      canAccess: boolean;
      canView: boolean;
      canCreate: boolean;
      canEdit: boolean;
      canDelete: boolean;
    }> = [];

    for (const base of BASE_ROLES) {
      const roleId = SYSTEM_ROLE_IDS[base];
      const defaults = seedPermissions(base);
      for (const s of ALL_SCREENS) {
        if (!existingSet.has(`${roleId}::${s.label}`)) {
          missingPerms.push({
            roleId,
            screenLabel: s.label,
            canAccess: defaults[s.label].access,
            canView: defaults[s.label].view,
            canCreate: defaults[s.label].create,
            canEdit: defaults[s.label].edit,
            canDelete: defaults[s.label].delete,
          });
        }
      }
    }

    const fixRoleUpdates = adminRoles
      .filter((r) => r.baseRole !== 'Super Admin')
      .map((r) => this.prisma.role.update({ where: { id: r.id }, data: { baseRole: 'Super Admin' } }));
    const adminRoleIds = adminRoles.map((r) => r.id);

    await Promise.all([
      missingPerms.length ? this.prisma.roleScreenPermission.createMany({ data: missingPerms }) : Promise.resolve(),
      ...fixRoleUpdates,
      adminRoleIds.length
        ? this.prisma.user.updateMany({
            where: {
              AND: [
                { OR: [{ baseRole: { not: 'Super Admin' } }, { canCreateMaster: false }] },
                { OR: [{ baseRole: 'Super Admin' }, { userRoles: { some: { roleId: { in: adminRoleIds } } } }] },
              ],
            },
            data: { baseRole: 'Super Admin', canCreateMaster: true },
          })
        : Promise.resolve(),
    ]);
  }

  /* ---------- helpers ---------- */
  private async writeMatrix(roleId: string, m: Matrix) {
    await this.prisma.$transaction([
      this.prisma.roleScreenPermission.deleteMany({ where: { roleId } }),
      this.prisma.roleScreenPermission.createMany({
        data: ALL_SCREENS.map((s) => ({
          roleId, screenLabel: s.label,
          canAccess: m[s.label].access, canView: m[s.label].view, canCreate: m[s.label].create,
          canEdit: m[s.label].edit, canDelete: m[s.label].delete,
        })),
      }),
    ]);
  }

  private async matrixOf(roleId: string, baseRole: BaseRole): Promise<Matrix> {
    return this.cache.getOrSet(`perm:matrix:${roleId}:${baseRole}`, ACCESS_TTL_MS, async () => {
      const rows = await this.prisma.roleScreenPermission.findMany({ where: { roleId } });
      const raw: Record<string, any> = {};
      for (const r of rows) raw[r.screenLabel] = { access: r.canAccess, view: r.canView, create: r.canCreate, edit: r.canEdit, delete: r.canDelete };
      return normalizePermissions(raw, baseRole);
    });
  }

  private publicUser(u: any, roleName?: string) {
    const link = u.userRoles?.[0];
    return {
      id: u.id,
      name: `${u.firstName} ${u.lastName}`.trim(),
      email: u.email,
      role: u.baseRole,
      roleId: link?.roleId ?? SYSTEM_ROLE_IDS[u.baseRole as BaseRole],
      roleName,
      department: u.department ?? '',
      designation: u.designation ?? '',
      managerId: u.managerId ?? null,
      canCreateMaster: u.canCreateMaster,
      status: u.status === 'ACTIVE' ? 'Active' : 'Inactive',
      lastLoginAt: u.lastLoginAt,
    };
  }

  private async withRoleNames(users: any[]) {
    if (users.length === 1 && users[0]?.userRoles?.[0]?.role?.name) {
      const u = users[0];
      return [this.publicUser(u, u.userRoles[0].role.name)];
    }
    const roles = await this.cache.getOrSet('access:role-names', ACCESS_TTL_MS, () =>
      this.prisma.role.findMany({ select: { id: true, name: true } }),
    );
    const names = new Map<string, string>(roles.map((r: any) => [r.id, r.name] as [string, string]));
    return users.map((u) => {
      const rid = u.userRoles?.[0]?.roleId ?? SYSTEM_ROLE_IDS[u.baseRole as BaseRole];
      return this.publicUser(u, names.get(rid));
    });
  }

  private splitName(name: string) {
    const parts = cap(name).split(' ');
    return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
  }

  /** Resolve roleId / base role name to a Role row. */
  private async resolveRole(roleId?: string, base?: string) {
    const id = roleId ?? (base ? SYSTEM_ROLE_IDS[base as BaseRole] : SYSTEM_ROLE_IDS['Local User']);
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role) throw new BadRequestException('Role not found.');
    return role;
  }

  private async createUserRow(d: { name: string; email: string; password: string; role?: string; roleId?: string; department?: string; designation?: string; managerId?: string; canCreateMaster?: boolean }) {
    const email = d.email.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('Email already registered.');
    const role = await this.resolveRole(d.roleId, d.role);
    if (d.managerId && !(await this.prisma.user.findUnique({ where: { id: d.managerId } }))) throw new BadRequestException('Manager not found.');
    const { firstName, lastName } = this.splitName(d.name);
    const user = await this.prisma.user.create({
      data: {
        email, firstName, lastName,
        passwordHash: await bcrypt.hash(d.password, 10),
        baseRole: role.baseRole,
        department: d.department || null, designation: d.designation || null,
        managerId: d.managerId || null, canCreateMaster: !!d.canCreateMaster,
        userRoles: { create: { roleId: role.id } },
      },
      include: { userRoles: true },
    });
    return user;
  }

  /* ---------- auth ---------- */
  async register(d: { name: string; email: string; password: string }) {
    // public sign-up always creates the lowest role; an admin promotes later
    const user = await this.createUserRow({ ...d, role: 'Local User' });
    return this.session(user);
  }

  async login(d: { email: string; password: string }) {
    const user = await this.prisma.user.findUnique({ where: { email: d.email.toLowerCase() }, include: { userRoles: true } });
    const bad = new UnauthorizedException('Invalid email or password.');
    if (!user || !user.passwordHash) throw bad;
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const s = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000);
      throw new ForbiddenException(`Too many attempts. Try again in ${s}s.`);
    }
    if (!(await bcrypt.compare(d.password, user.passwordHash))) {
      const fails = user.failedLogins + 1;
      await this.prisma.user.update({
        where: { id: user.id },
        data: fails >= MAX_FAILS ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MS) } : { failedLogins: fails },
      });
      throw bad;
    }
    if (user.status !== 'ACTIVE') throw new ForbiddenException('Account is inactive. Contact your administrator.');
    const fresh = await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }, include: { userRoles: true } });
    return this.session(fresh);
  }

  private async session(user: any) {
    const token = await this.jwt.signAsync({ sub: user.id, email: user.email, role: user.baseRole }, { expiresIn: '8h' });
    return { token, ...(await this.me(user)) };
  }

  /** current user + their permission matrix */
  async me(user: any) {
    return this.cache.getOrSet(`access:me:${user.id}`, USER_TTL_MS, async () => {
      const [pub] = await this.withRoleNames([user]);
      const roleId = pub.roleId;
      return { user: pub, permissions: await this.matrixOf(roleId, user.baseRole) };
    });
  }

  async changePassword(user: any, d: { current: string; next: string }) {
    if (!user.passwordHash || !(await bcrypt.compare(d.current, user.passwordHash))) throw new BadRequestException('Current password is wrong.');
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(d.next, 10) } });
    this.invalidateAuthAndAccess();
    return { ok: true };
  }

  /* ---------- users (Super Admin) ---------- */
  async listUsers() {
    return this.cache.getOrSet('access:users', USER_TTL_MS, async () =>
      this.withRoleNames(
        await this.prisma.user.findMany({
          relationLoadStrategy: 'join',
          include: { userRoles: true },
          orderBy: { createdAt: 'asc' },
        }),
      ),
    );
  }

  async createUser(d: any) {
    const u = await this.createUserRow(d);
    this.invalidateAuthAndAccess();
    return (await this.withRoleNames([u]))[0];
  }

  async updateUser(actor: any, id: string, d: any) {
    const target = await this.prisma.user.findUnique({ where: { id }, include: { userRoles: true } });
    if (!target) throw new NotFoundException('User not found.');
    const data: any = {};
    if (d.name !== undefined) Object.assign(data, this.splitName(d.name));
    if (d.department !== undefined) data.department = d.department || null;
    if (d.designation !== undefined) data.designation = d.designation || null;
    if (d.canCreateMaster !== undefined) data.canCreateMaster = d.canCreateMaster;
    if (d.managerId !== undefined) {
      if (d.managerId === id) throw new BadRequestException('A user cannot report to themselves.');
      data.managerId = d.managerId || null;
    }
    if (d.status !== undefined) {
      if (id === actor.id && d.status === 'Inactive') throw new BadRequestException('You cannot deactivate yourself.');
      data.status = d.status === 'Active' ? 'ACTIVE' : 'INACTIVE';
    }
    let newRole: any = null;
    if (d.roleId !== undefined || d.role !== undefined) {
      newRole = await this.resolveRole(d.roleId, d.role);
      if (id === actor.id && newRole.baseRole !== 'Super Admin') throw new BadRequestException('You cannot remove your own Super Admin role.');
      data.baseRole = newRole.baseRole;
    }
    if (data.baseRole === undefined && data.status === 'INACTIVE' && target.baseRole === 'Super Admin') {
      const others = await this.prisma.user.count({ where: { baseRole: 'Super Admin', status: 'ACTIVE', id: { not: id } } });
      if (!others) throw new BadRequestException('At least one active Super Admin is required.');
    }
    await this.prisma.user.update({ where: { id }, data });
    if (newRole) {
      await this.prisma.userRole.deleteMany({ where: { userId: id } });
      await this.prisma.userRole.create({ data: { userId: id, roleId: newRole.id } });
    }
    this.invalidateAuthAndAccess();
    return (await this.withRoleNames([await this.prisma.user.findUniqueOrThrow({ relationLoadStrategy: 'join', where: { id }, include: { userRoles: true } })]))[0];
  }

  /* ---------- roles (Super Admin) ---------- */
  async listRoles() {
    return this.cache.getOrSet('access:roles', ACCESS_TTL_MS, async () => {
      const [roles, allPerms] = await Promise.all([
        this.prisma.role.findMany({
          relationLoadStrategy: 'join',
          orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
          include: { userRoles: { select: { userId: true } } },
        }),
        this.prisma.roleScreenPermission.findMany(),
      ]);
      const rawByRole = new Map<string, Record<string, any>>();
      for (const p of allPerms) {
        let map = rawByRole.get(p.roleId);
        if (!map) {
          map = {};
          rawByRole.set(p.roleId, map);
        }
        map[p.screenLabel] = {
          access: p.canAccess,
          view: p.canView,
          create: p.canCreate,
          edit: p.canEdit,
          delete: p.canDelete,
        };
      }
      return roles.map((r) => ({
        id: r.id,
        name: r.name,
        baseRole: r.baseRole,
        isSystem: r.isSystem,
        memberCount: r.userRoles.length,
        permissions: normalizePermissions(rawByRole.get(r.id) ?? {}, r.baseRole as BaseRole),
      }));
    });
  }

  async createRole(d: { name: string; baseRole: string; copyFromId?: string }) {
    const name = cap(d.name);
    if (!name) throw new BadRequestException('Role name is required.');
    if (name.length > ROLE_NAME_MAX) throw new BadRequestException(`Role name max ${ROLE_NAME_MAX} characters.`);
    if (!CUSTOM_BASE_ROLES.includes(d.baseRole as BaseRole)) throw new BadRequestException('Base role must be Local Admin or Local User.');
    if (await this.prisma.role.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } })) throw new ConflictException('A role with this name already exists.');
    let start: Matrix;
    if (d.copyFromId) {
      const src = await this.prisma.role.findUnique({ where: { id: d.copyFromId } });
      if (!src) throw new BadRequestException('Role to copy was not found.');
      start = normalizePermissions(await this.matrixOf(src.id, src.baseRole as BaseRole), d.baseRole as BaseRole);
    } else start = seedPermissions(d.baseRole as BaseRole);
    const role = await this.prisma.role.create({ data: { name, baseRole: d.baseRole, isSystem: false } });
    await this.writeMatrix(role.id, start);
    this.invalidateAuthAndAccess();
    return {
      id: role.id,
      name: role.name,
      baseRole: role.baseRole,
      isSystem: role.isSystem,
      memberCount: 0,
      permissions: start,
    };
  }

  async savePermissions(id: string, perms: Record<string, Record<string, boolean>>) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: { _count: { select: { userRoles: true } } },
    });
    if (!role) throw new NotFoundException('Role not found.');
    if (role.baseRole === 'Super Admin') throw new ForbiddenException('Super Admin permissions cannot be changed.');
    for (const [label, cell] of Object.entries(perms)) {
      if (!ALL_SCREENS.some((s) => s.label === label)) throw new BadRequestException(`Unknown screen: ${label}`);
      for (const k of Object.keys(cell)) if (!(ACTIONS as readonly string[]).includes(k)) throw new BadRequestException(`Unknown action: ${k}`);
    }
    const nextMatrix = normalizePermissions(perms, role.baseRole as BaseRole);
    await this.writeMatrix(id, nextMatrix);
    this.invalidateAuthAndAccess();
    return {
      id: role.id,
      name: role.name,
      baseRole: role.baseRole,
      isSystem: role.isSystem,
      memberCount: role._count.userRoles,
      permissions: nextMatrix,
    };
  }

  async deleteRole(id: string) {
    const role = await this.prisma.role.findUnique({ where: { id }, include: { userRoles: true } });
    if (!role) throw new NotFoundException('Role not found.');
    if (role.isSystem) throw new ForbiddenException('System roles cannot be deleted.');
    if (role.userRoles.length) throw new BadRequestException('Role is still assigned to users. Move them first.');
    await this.prisma.role.delete({ where: { id } });
    this.invalidateAuthAndAccess();
    return { ok: true };
  }
}
