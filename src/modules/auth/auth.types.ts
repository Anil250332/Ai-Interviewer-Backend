import type { PublicUserDto } from '../user/user.types.js';

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface AuthTokenBundle {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface AuthResult extends AuthTokenBundle {
  user: PublicUserDto;
}
