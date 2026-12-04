
import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';

import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../database/prisma.service.js';
import { SYSTEM_ROLE_IDS } from '../access/access-model.js';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';

@Injectable()
export class AuthService {
  constructor(
    private jwt: JwtService,
    private prisma: PrismaService,
  ) {}

  async login(user: any) {
    if (
      !user?.email ||
      typeof user.email !== 'string' ||
      !user?.password ||
      typeof user.password !== 'string'
    ) {
      throw new BadRequestException(
        'Email and password are required.',
      );
    }

    const email = user.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: { email },
      include: {
        userRoles: {
          include: {
            role: true,
          },
        },
      },
    });

    if (
      !existing ||
      !existing.passwordHash ||
      !(await bcrypt.compare(
        user.password,
        existing.passwordHash,
      ))
    ) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    if (existing.status !== 'ACTIVE') {
      throw new ForbiddenException('Account is inactive. Contact your administrator.');
    }

    await this.prisma.user.update({
      where: { id: existing.id },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    const roles = Array.from(
      new Set(
        [
          ...existing.userRoles.map(({ role }) => role.name),
          existing.baseRole,
        ].filter(Boolean),
      ),
    );

    const accessToken = this.jwt.sign({
      sub: existing.id,
      email: existing.email,
      roles,
    });

    return {
      access_token: accessToken,
      user: {
        id: existing.id,
        email: existing.email,
        firstName: existing.firstName,
        lastName: existing.lastName,
        status: existing.status,
        companyId: existing.companyId,
        baseRole: existing.baseRole,
        department: existing.department,
        designation: existing.designation,
        managerId: existing.managerId,
        canCreateMaster: existing.canCreateMaster,
        roles: existing.userRoles.length
          ? existing.userRoles.map(({ role }) => ({
              id: role.id,
              name: role.name,
            }))
          : [{ id: SYSTEM_ROLE_IDS[existing.baseRole as keyof typeof SYSTEM_ROLE_IDS] ?? 'role-local-user', name: existing.baseRole }],
      },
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
      throw new BadRequestException(
        'Required signup fields are missing.',
      );
    }

    if (
      typeof data.admin.email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.admin.email.trim())
    ) {
      throw new BadRequestException('Invalid email address.');
    }

    if (
      typeof data.admin.password !== 'string' ||
      data.admin.password.length < 8
    ) {
      throw new BadRequestException(
        'Password must be at least 8 characters long.',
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

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existingUser) {
      throw new ConflictException('Email or company code already exists.');
    }

    try {
      const passwordHash = await bcrypt.hash(
        data.admin.password,
        12,
      );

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
          let company = await tx.company.findFirst({
            where: {
              OR: [
                { code: { equals: companyCode, mode: 'insensitive' } },
                { name: { equals: companyName, mode: 'insensitive' } },
              ],
            },
          });

          if (!company) {
            company = await tx.company.create({
              data: {
                name: companyName,
                code: companyCode,
                email: data.company.email?.trim().toLowerCase(),
                phone: data.company.phone?.trim(),
                address: data.company.address?.trim(),
              },
            });
          }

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

      const roles = Array.from(
        new Set([
          ...result.user.userRoles.map(({ role }) => role.name),
          result.user.baseRole,
        ]),
      );

      const accessToken = this.jwt.sign({
        sub: result.user.id,
        email: result.user.email,
        roles,
      });

      return {
        access_token: accessToken,
        user: {
          id: result.user.id,
          email: result.user.email,
          firstName: result.user.firstName,
          lastName: result.user.lastName,
          status: result.user.status,
          companyId: result.company.id,
          baseRole: result.user.baseRole,
          department: result.user.department,
          designation: result.user.designation,
          canCreateMaster: result.user.canCreateMaster,
          roles: result.user.userRoles.map(({ role }) => ({
            id: role.id,
            name: role.name,
          })),
        },
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Email or company code already exists.',
        );
      }

      throw error;
    }
  }
}
