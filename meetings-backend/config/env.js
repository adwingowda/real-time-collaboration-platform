/**
 * Centralized environment configuration helpers.
 * Fails fast when JWT_SECRET is missing instead of falling back to an insecure literal.
 */
const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET environment variable must be defined');
  }
  return secret;
};

const getClientOrigins = () => {
  const raw = process.env.CLIENT_URL || 'http://localhost:3000';
  return raw.split(',').map((origin) => origin.trim()).filter(Boolean);
};

module.exports = {
  getJwtSecret,
  getClientOrigins,
};
