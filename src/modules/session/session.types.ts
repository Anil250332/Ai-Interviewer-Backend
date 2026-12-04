export interface SessionEntity {
  id: string;
  userId: string;
  sessionId: string;
  tokenFamilyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBy: string | null;
  revokedReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicSessionDto {
  sessionId: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  isCurrent: boolean;
}

export interface CreateSessionInput {
  userId: string;
  sessionId: string;
  tokenFamilyId: string;
  refreshTokenHash: string;
  expiresAt: Date;
}

export interface ClaimRotationInput {
  sessionId: string;
  userId: string;
  tokenFamilyId: string;
  refreshTokenHash: string;
  replacedBySessionId: string;
}
