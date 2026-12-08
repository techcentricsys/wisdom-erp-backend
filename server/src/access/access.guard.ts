import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../database/prisma.service.js';
import { CacheService } from '../database/cache.service.js';

const AUTH_USER_TTL_MS = 30_000;

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException('Please log in.');
    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Session expired. Please log in again.');
    }
    const user = await this.cache.getOrSet(
      `auth:user:${payload.sub}`,
      AUTH_USER_TTL_MS,
      () =>
        this.prisma.user.findUnique({
          relationLoadStrategy: 'join',
          where: { id: payload.sub },
          include: { userRoles: { include: { role: true } } },
        }),
    );
    if (!user || user.status !== 'ACTIVE') throw new UnauthorizedException('Account is not active.');
    req.accessUser = user;
    return true;
  }
}

@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const u = ctx.switchToHttp().getRequest().accessUser;
    if (u?.baseRole !== 'Super Admin') throw new ForbiddenException('Super Admin only.');
    return true;
  }
}
