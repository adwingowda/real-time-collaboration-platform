const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { getJwtSecret } = require('../config/env');

/**
 * Verifies a JWT and loads the active user document (without password).
 */
const authenticateToken = async (token) => {
  const decoded = jwt.verify(token, getJwtSecret());
  const user = await User.findById(decoded.id).select('-password');
  if (!user) {
    throw new Error('User not found');
  }
  return user;
};

const protect = async (req, res, next) => {
  try {
    let token;

    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    } else if (req.query && typeof req.query.token === 'string') {
      // Allows authenticated browser file downloads / inline previews via signed bearer query when header is unavailable
      token = req.query.token;
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized to access this route',
      });
    }

    req.user = await authenticateToken(token);
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized to access this route',
    });
  }
};

module.exports = { protect, authenticateToken };
