process.env.NODE_ENV = 'test';
process.env.PORT = '5000';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/ai_voice_interviewer_test';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.CORS_ALLOWED_ORIGINS = '';
process.env.JWT_ACCESS_SECRET =
  'test_access_secret_key_that_is_over_64_characters_long_for_hs256_signing_01';
process.env.JWT_REFRESH_SECRET =
  'test_refresh_secret_key_that_is_different_and_over_64_characters_long_02';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_ISSUER = 'ai-voice-interviewer';
process.env.JWT_AUDIENCE = 'ai-voice-interviewer-client';
process.env.LOG_LEVEL = 'silent';
process.env.API_DOCS_ENABLED = 'true';
process.env.TRUST_PROXY = 'false';
process.env.RATE_LIMIT_ENABLED = 'true';
process.env.RATE_LIMIT_STORE = 'memory';
