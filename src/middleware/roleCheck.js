// This middleware takes an array of roles that are allowed to access a route
const roleCheck = (allowedRoles) => {
    return (req, res, next) => {
        // req.user was previously attached by the auth middleware
        if (!req.user || !req.user.role) {
            return res.status(403).json({ message: 'Access denied: No role information provided.' });
        }

        // Super admins can access any restricted route
        if (req.user.role === 'super-admin') {
            return next();
        }

        // Allow access if user role is in the permitted roles list
        const userRole = (req.user.role || '').toLowerCase();
        const lowerAllowedRoles = allowedRoles.map(r => r.toLowerCase());

        if (lowerAllowedRoles.includes(userRole)) {
            return next();
        }

        return res.status(403).json({ message: 'Access denied: Your role does not have permission.' });
    };
};

module.exports = roleCheck;
