import { AppError } from '../../core/errors/app.error.js';
import type { UserRepository } from './user.repository.js';
import type { PublicUserDto, UpdateUserProfileInput } from './user.types.js';

export class UserService {
  constructor(private readonly userRepository: UserRepository) {}

  async getCurrentUserProfile(userId: string): Promise<PublicUserDto> {
    const user = await this.userRepository.findActivePublicById(userId);
    if (!user) {
      throw AppError.notFound('User account not found');
    }
    return user;
  }

  async updateCurrentUserProfile(
    userId: string,
    input: UpdateUserProfileInput,
  ): Promise<PublicUserDto> {
    const updated = await this.userRepository.updateProfileById(userId, {
      name: input.name.trim(),
    });
    if (!updated) {
      throw AppError.notFound('User account not found');
    }
    return updated;
  }
}
