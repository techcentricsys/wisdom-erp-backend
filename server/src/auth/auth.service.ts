
import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';

import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../database/prisma.service.js';
import { CacheService } from '../database/cache.service.js';
import { SYSTEM_ROLE_IDS } from '../access/access-model.js';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const MAX_FAILED_LOGINS = 5;
const LOCK_DURATION_MS = 60_000;
const PROFILE_TTL_MS = 30_000;

@Injectable()
export class AuthService {
  constructor(
    private jwt: JwtService,
    private prisma: PrismaService,
    private cache: CacheService,
  ) {}

  private buildRoleNames(user: any): string[] {
    return Array.from(
      new Set(
        [
          ...(user.userRoles ?? []).map(({ role }: any) => role.name),
          user.baseRole,
        ].filter(Boolean),
      ),
    );
  }

  private formatUser(user: any) {
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      status: user.status,
      companyId: user.companyId,
      baseRole: user.baseRole,
      department: user.department,
      designation: user.designation,
      managerId: user.managerId ?? null,
      canCreateMaster: user.canCreateMaster,
      roles: user.userRoles?.length
        ? user.userRoles.map(({ role }: any) => ({
            id: role.id,
            name: role.name,
          }))
        : [
            {
              id:
                SYSTEM_ROLE_IDS[user.baseRole as keyof typeof SYSTEM_ROLE_IDS] ??
                'role-local-user',
              name: user.baseRole,
            },
          ],
    };
  }

  async login(user: any) {
    if (
      !user?.email ||
      typeof user.email !== 'string' ||
      !user?.password ||
      typeof user.password !== 'string'
    ) {
      throw new BadRequestException('Email and password are required.');
    }

    const email = user.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      relationLoadStrategy: 'join',
      where: { email },
      include: {
        userRoles: {
          include: {
            role: true,
          },
        },
      },
    });

    if (!existing || !existing.passwordHash) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    if (existing.lockedUntil && existing.lockedUntil > new Date()) {
      const waitSeconds = Math.ceil(
        (existing.lockedUntil.getTime() - Date.now()) / 1000,
      );
      throw new ForbiddenException(
        `Too many failed login attempts. Try again in ${waitSeconds}s.`,
      );
    }

    const validPassword = await bcrypt.compare(
      user.password,
      existing.passwordHash,
    );
    if (!validPassword) {
      const nextFails = existing.failedLogins + 1;
      await this.prisma.user.update({
        where: { id: existing.id },
        data:
          nextFails >= MAX_FAILED_LOGINS
            ? {
                failedLogins: 0,
                lockedUntil: new Date(Date.now() + LOCK_DURATION_MS),
              }
            : { failedLogins: nextFails },
      });
      throw new UnauthorizedException('Invalid email or password.');
    }

    if (existing.status !== 'ACTIVE') {
      throw new ForbiddenException(
        'Account is inactive. Contact your administrator.',
      );
    }

    await this.prisma.user.update({
      where: { id: existing.id },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    const roles = this.buildRoleNames(existing);
    const accessToken = this.jwt.sign({
      sub: existing.id,
      email: existing.email,
      roles,
    });

    return {
      access_token: accessToken,
      user: this.formatUser(existing),
    };
  }

  async profile(userId: string) {
    const user = await this.cache.getOrSet(
      `auth:profile:${userId}`,
      PROFILE_TTL_MS,
      () =>
        this.prisma.user.findUnique({
          relationLoadStrategy: 'join',
          where: { id: userId },
          include: {
            userRoles: {
              include: {
                role: true,
              },
            },
          },
        }),
    );

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Account is not active.');
    }

    return {
      sub: user.id,
      ...this.formatUser(user),
      roles: this.buildRoleNames(user),
    };
  }

  async signup(data: any) {
    if (
      !data?.company?.name ||
      !data?.company?.code ||
      !data?.admin?.email ||
      !data?.admin?.password ||
      !data?.admin?.full_name
    ) {
      throw new BadRequestException('Required signup fields are missing.');
    }

    if (
      typeof data.admin.email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.admin.email.trim())
    ) {
      throw new BadRequestException('Invalid email address.');
    }

    if (
      typeof data.admin.password !== 'string' ||
      data.admin.password.length < 8 ||
      !/[A-Za-z]/.test(data.admin.password) ||
      !/\d/.test(data.admin.password)
    ) {
      throw new BadRequestException(
        'Password must be at least 8 characters and include both letters and numbers.',
      );
    }

    const email = data.admin.email.trim().toLowerCase();
    const companyName = data.company.name.trim();
    const companyCode = data.company.code.trim().toUpperCase();
    const fullName = data.admin.full_name.trim();

    if (!companyName || !companyCode || !fullName) {
      throw new BadRequestException(
        'Company name, company code, and full name cannot be empty.',
      );
    }

    const [existingUser, existingCompany] = await Promise.all([
      this.prisma.user.findUnique({
        where: { email },
        select: { id: true },
      }),
      this.prisma.company.findFirst({
        where: { code: { equals: companyCode, mode: 'insensitive' } },
        select: { id: true },
      }),
    ]);

    if (existingUser) {
      throw new ConflictException('An account with this email already exists.');
    }
    if (existingCompany) {
      throw new ConflictException('A company with this code already exists.');
    }

    try {
      const passwordHash = await bcrypt.hash(data.admin.password, 12);

      const superAdminRoleId = SYSTEM_ROLE_IDS['Super Admin'];
      const adminRole = await this.prisma.role.upsert({
        where: {
          id: superAdminRoleId,
        },
        update: {
          baseRole: 'Super Admin',
          isSystem: true,
        },
        create: {
          id: superAdminRoleId,
          name: 'Super Admin',
          description: 'Super Admin (system role)',
          baseRole: 'Super Admin',
          isSystem: true,
        },
      });

      const result = await this.prisma.$transaction(
        async (tx) => {
          const company = await tx.company.create({
            data: {
              name: companyName,
              code: companyCode,
              email: data.company.email?.trim().toLowerCase(),
              phone: data.company.phone?.trim(),
              address: data.company.address?.trim(),
            },
          });

          const nameParts = fullName.split(/\s+/);

          const user = await tx.user.create({
            data: {
              email,
              passwordHash,
              firstName: nameParts[0],
              lastName: nameParts.slice(1).join(' '),
              baseRole: 'Super Admin',
              canCreateMaster: true,
              department: 'Management',
              designation: 'Administrator',
              status: 'ACTIVE',
              lastLoginAt: new Date(),
              company: {
                connect: {
                  id: company.id,
                },
              },
              userRoles: {
                create: {
                  role: {
                    connect: {
                      id: adminRole.id,
                    },
                  },
                },
              },
            },
            include: {
              userRoles: {
                include: {
                  role: true,
                },
              },
            },
          });

          return {
            user,
            company,
          };
        },
        { maxWait: 15_000, timeout: 20_000 },
      );

      this.cache.invalidatePrefixes('auth:', 'access:', 'scope:');

      const roles = this.buildRoleNames(result.user);
      const accessToken = this.jwt.sign({
        sub: result.user.id,
        email: result.user.email,
        roles,
      });

      return {
        access_token: accessToken,
        user: this.formatUser(result.user),
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const target = Array.isArray(error.meta?.target)
          ? error.meta.target.map(String)
          : [];
        if (target.includes('email')) {
          throw new ConflictException(
            'An account with this email already exists.',
          );
        }
        if (target.includes('code')) {
          throw new ConflictException('A company with this code already exists.');
        }
        throw new ConflictException('Email or company code already exists.');
      }

      throw error;
    }
  }
}
