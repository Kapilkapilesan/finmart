const activeUserCheck = (req, res, next) => {
    if (!req.user || !req.user.status) {
        // If status is missing, we might want to default to block or allow.
        // Assuming super-admin bypasses the check or we strictly require 'Active'.
        if (req.user && (req.user.role === 'super-admin' || req.user.role === 'admin')) {
            return next();
        }
        return res.status(403).json({ message: 'Access denied: User status is unknown or inactive.' });
    }

    if (req.user.status.toLowerCase() !== 'active') {
        return res.status(403).json({ message: 'Access denied: Your account is currently inactive.' });
    }

    next();
};

module.exports = activeUserCheck;
