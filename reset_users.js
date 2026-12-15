const bcrypt = require('bcryptjs');
const pool = require('./src/config/db');

async function resetUsers() {
    try {
        const hash = await bcrypt.hash('123456', 10);
        console.log(`Hash for '123456': ${hash}`);

        // Truncate users and re-insert correctly
        await pool.query('DELETE FROM users');
        await pool.query(
            'INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)',
            [
                'System Admin', 'admin@gmail.com', hash, 'admin', true,
                'Warehouse Manager', 'manager@gmail.com', hash, 'manager', true
            ]
        );

        console.log('✅ Users reset successfully with correct emails and password "123456"');

        // Double check
        const [rows] = await pool.query('SELECT id, email, role, length(email) as email_len FROM users');
        console.table(rows);
    } catch (err) {
        console.error('Error resetting users:', err.message);
    } finally {
        process.exit();
    }
}

resetUsers();
