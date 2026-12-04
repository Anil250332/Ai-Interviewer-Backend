import type { Context } from 'hono';
import { AppError } from '../../core/errors/app.error.js';
import { sendSuccess } from '../../core/responses/api.response.js';
import type { AppEnv } from '../../core/types/context.types.js';
import type { UserService } from './user.service.js';
import type { UpdateUserProfileInput } from './user.types.js';

export class UserController {
  constructor(private readonly userService: UserService) {}

  getMe = async (c: Context<AppEnv>) => {
    const authUser = c.get('user');
    if (!authUser) {
      throw AppError.unauthorized('Authentication required');
    }

    const user = await this.userService.getCurrentUserProfile(authUser.id);
    return sendSuccess(c, user, 'User profile fetched successfully', 200);
  };

  updateMe = async (c: Context<AppEnv>, body: UpdateUserProfileInput) => {
    const authUser = c.get('user');
    if (!authUser) {
      throw AppError.unauthorized('Authentication required');
    }

    const user = await this.userService.updateCurrentUserProfile(authUser.id, body);
    return sendSuccess(c, user, 'User profile updated successfully', 200);
  };
}
