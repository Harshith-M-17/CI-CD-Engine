import { ConflictException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { User } from './schemas/user.schema';
import { Session } from './schemas/session.schema';
import { Build } from '../builds/schemas/build.schema';
import { LoginDto, RegisterDto } from './dto/auth.dto';
import { hashPassword, verifyPassword } from './password';

export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export interface AuthResult {
  accessToken: string;
  /** Opaque token for the httpOnly cookie; never put in a response body */
  refreshToken: string;
  user: { id: string; email: string; name: string | null };
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private dummyHash: Promise<string>;

  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Session.name) private readonly sessions: Model<Session>,
    @InjectModel(Build.name) private readonly builds: Model<Build>,
    private readonly jwt: JwtService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResult> {
    const email = dto.email.toLowerCase();
    if (await this.users.exists({ email })) {
      throw new ConflictException('An account with this email already exists');
    }
    const isFirstUser = (await this.users.countDocuments()) === 0;

    let user: User;
    try {
      user = await this.users.create({
        email,
        name: dto.name ?? null,
        passwordHash: await hashPassword(dto.password),
      });
    } catch (error) {
      if (error.code === 11000) {
        throw new ConflictException('An account with this email already exists'); // lost a race
      }
      throw error;
    }

    // Self-hosted, single owner: builds made before accounts existed belong to the first user
    if (isFirstUser) {
      const adopted = await this.builds.updateMany({ owner: null }, { $set: { owner: user._id } });
      if (adopted.modifiedCount > 0) {
        this.logger.log(`First user ${email} adopted ${adopted.modifiedCount} existing build(s)`);
      }
    }
    return this.issueTokens(user);
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    const user = await this.users
      .findOne({ email: dto.email.toLowerCase() })
      .select('+passwordHash');
    // Hash even for unknown emails, so response time does not reveal which emails exist
    this.dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
    const valid = await verifyPassword(dto.password, user?.passwordHash ?? (await this.dummyHash));
    if (!user || !valid) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.issueTokens(user);
  }

  /**
   * Refresh token rotation: each refresh token works once. Presenting a token
   * that was already rotated means it was copied (stolen), so every session of
   * that user is revoked and they must log in again.
   */
  async refresh(refreshToken: string | undefined): Promise<AuthResult> {
    if (!refreshToken) {
      throw new UnauthorizedException('No session');
    }
    const session = await this.sessions.findOne({ tokenHash: sha256(refreshToken) });
    if (!session || session.expiresAt <= new Date()) {
      throw new UnauthorizedException('Session expired');
    }

    if (session.revokedAt) {
      if (session.revokedReason === 'rotated') {
        await this.sessions.updateMany(
          { user: session.user, revokedAt: null },
          { $set: { revokedAt: new Date(), revokedReason: 'reuse-detected' } },
        );
        this.logger.warn(`Refresh token reuse for user ${session.user}: all sessions revoked`);
      }
      throw new UnauthorizedException('Session revoked');
    }

    // Atomic: if two requests race with the same token, only one wins
    const claimed = await this.sessions.findOneAndUpdate(
      { _id: session._id, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'rotated' } },
    );
    const user = claimed && (await this.users.findById(session.user));
    if (!user) {
      throw new UnauthorizedException('Session revoked');
    }
    return this.issueTokens(user);
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken) {
      await this.sessions.updateOne(
        { tokenHash: sha256(refreshToken), revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: 'logout' } },
      );
    }
  }

  async me(userId: string) {
    const user = await this.users.findById(userId);
    if (!user) {
      throw new UnauthorizedException('Account no longer exists');
    }
    return this.publicUser(user);
  }

  private async issueTokens(user: User): Promise<AuthResult> {
    const accessToken = await this.jwt.signAsync({ sub: user.id, email: user.email });
    const refreshToken = randomBytes(32).toString('base64url'); // 256 bits of randomness
    await this.sessions.create({
      user: user._id,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    });
    return { accessToken, refreshToken, user: this.publicUser(user) };
  }

  private publicUser(user: User) {
    return { id: user.id, email: user.email, name: user.name ?? null };
  }
}
