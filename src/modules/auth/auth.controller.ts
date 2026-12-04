import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { COOKIE_NAMES } from '../../config/constants.js';
import { getEnv } from '../../config/env.js';
import { getRefreshCookieOptions } from '../../config/security.js';
import { AppError } from '../../core/errors/app.error.js';
import { sendPaginated, sendSuccess } from '../../core/responses/api.response.js';
import type { AuthenticatedUser } from '../../core/types/common.types.js';
import type { AppEnv } from '../../core/types/context.types.js';
import { CSRF_COOKIE_NAME } from '../../middleware/csrf.middleware.js';
import { verifyAccessToken } from '../../utils/jwt.js';
import type { AuthService } from './auth.service.js';
import type { LoginInput, RegisterInput } from './auth.types.js';

export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private setAuthCookies(c: Context<AppEnv>, refreshToken: string, csrfToken: string): void {
    const refreshOpts = getRefreshCookieOptions();
    const isProd = getEnv().NODE_ENV === 'production';

    setCookie(c, refreshOpts.name, refreshToken, {
      httpOnly: refreshOpts.httpOnly,
      secure: refreshOpts.secure,
      sameSite: refreshOpts.sameSite,
      path: refreshOpts.path,
      maxAge: refreshOpts.maxAge,
    });

    setCookie(c, CSRF_COOKIE_NAME, csrfToken, {
      httpOnly: false,
      secure: isProd,
      sameSite: 'Lax',
      path: '/',
      maxAge: refreshOpts.maxAge,
    });
  }

  private clearAuthCookies(c: Context<AppEnv>): void {
    const refreshOpts = getRefreshCookieOptions();
    const isProd = getEnv().NODE_ENV === 'production';

    deleteCookie(c, refreshOpts.name, {
      path: refreshOpts.path,
      secure: refreshOpts.secure,
      sameSite: refreshOpts.sameSite,
    });

    deleteCookie(c, CSRF_COOKIE_NAME, {
      path: '/',
      secure: isProd,
      sameSite: 'Lax',
    });
  }

  register = async (c: Context<AppEnv>, body: RegisterInput) => {
    const result = await this.authService.register(body);
    this.setAuthCookies(c, result.refreshToken, result.csrfToken);

    return sendSuccess(
      c,
      {
        user: result.user,
        accessToken: result.accessToken,
        tokenType: result.tokenType,
        expiresIn: result.expiresIn,
        csrfToken: result.csrfToken,
      },
      'Account registered successfully',
      201,
    );
  };

  login = async (c: Context<AppEnv>, body: LoginInput) => {
    const result = await this.authService.login(body);
    this.setAuthCookies(c, result.refreshToken, result.csrfToken);

    return sendSuccess(
      c,
      {
        user: result.user,
        accessToken: result.accessToken,
        tokenType: result.tokenType,
        expiresIn: result.expiresIn,
        csrfToken: result.csrfToken,
      },
      'Logged in successfully',
      200,
    );
  };

  refresh = async (c: Context<AppEnv>) => {
    const rawRefreshToken = getCookie(c, COOKIE_NAMES.REFRESH_TOKEN);
    if (!rawRefreshToken) {
      throw AppError.unauthorized('Refresh token cookie is required');
    }

    try {
      const result = await this.authService.refresh(rawRefreshToken);
      this.setAuthCookies(c, result.refreshToken, result.csrfToken);

      return sendSuccess(
        c,
        {
          accessToken: result.accessToken,
          tokenType: result.tokenType,
          expiresIn: result.expiresIn,
          csrfToken: result.csrfToken,
        },
        'Tokens refreshed successfully',
        200,
      );
    } catch (error) {
      this.clearAuthCookies(c);
      throw error;
    }
  };

  logout = async (c: Context<AppEnv>) => {
    const rawRefreshToken = getCookie(c, COOKIE_NAMES.REFRESH_TOKEN);
    let authenticatedUser: AuthenticatedUser | undefined = c.get('user');

    if (!authenticatedUser) {
      const authHeader = c.req.header('authorization');
      if (authHeader?.toLowerCase().startsWith('bearer ')) {
        const token = authHeader.slice(7).trim();
        if (token) {
          try {
            const claims = await verifyAccessToken(token);
            authenticatedUser = {
              id: claims.sub,
              role: claims.role,
              tokenFamilyId: claims.fid,
              tokenId: claims.jti,
            };
          } catch {
            // Fall back to refresh cookie if access token is expired
          }
        }
      }
    }

    try {
      await this.authService.logout({
        ...(rawRefreshToken ? { rawRefreshToken } : {}),
        ...(authenticatedUser ? { authenticatedUser } : {}),
      });
    } finally {
      this.clearAuthCookies(c);
    }

    return sendSuccess(c, { loggedOut: true as const }, 'Logged out successfully', 200);
  };

  logoutAll = async (c: Context<AppEnv>) => {
    const authUser = c.get('user');
    if (!authUser) {
      throw AppError.unauthorized('Authentication required');
    }

    const result = await this.authService.logoutAll(authUser.id);
    this.clearAuthCookies(c);

    return sendSuccess(c, result, 'All sessions revoked successfully', 200);
  };

  listSessions = async (
    c: Context<AppEnv>,
    query: { limit?: number | undefined; cursor?: string | undefined },
  ) => {
    const authUser = c.get('user');
    if (!authUser) {
      throw AppError.unauthorized('Authentication required');
    }

    const result = await this.authService.listActiveSessions(authUser.id, authUser.tokenFamilyId, {
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
    });

    return sendPaginated(c, result.items, result.meta, 'Active sessions fetched successfully');
  };
}
