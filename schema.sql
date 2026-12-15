CREATE DATABASE IF NOT EXISTS supermarket_db;
USE supermarket_db;

-- Table for internal staff (Admin and Manager)
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  firebase_uid VARCHAR(128) UNIQUE NULL,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NULL, -- Can be null if using Firebase Auth exclusively
  role ENUM('admin', 'manager') DEFAULT 'manager',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  is_active BOOLEAN DEFAULT TRUE
);

-- Table for products available in the supermarket
CREATE TABLE IF NOT EXISTS products (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  sku VARCHAR(50) UNIQUE NOT NULL,
  category VARCHAR(100),
  price DECIMAL(10, 2) NOT NULL,
  unit VARCHAR(20), -- e.g., kg, unit, pack
  description TEXT,
  image_url VARCHAR(500),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Table to manage product stock levels
CREATE TABLE IF NOT EXISTS inventory (
  id INT AUTO_INCREMENT PRIMARY KEY,
  product_id INT NOT NULL,
  quantity INT DEFAULT 0,
  min_stock_alert INT DEFAULT 5,
  location VARCHAR(100), -- e.g., Aisle 4, Warehouse A
  last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

-- Table for external suppliers
CREATE TABLE IF NOT EXISTS suppliers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  contact_person VARCHAR(100),
  phone VARCHAR(20),
  email VARCHAR(255),
  address TEXT
);

-- Table for supply orders
CREATE TABLE IF NOT EXISTS orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  supplier_id INT NOT NULL,
  created_by INT NOT NULL,
  status ENUM('pending', 'received', 'cancelled') DEFAULT 'pending',
  total_amount DECIMAL(15, 2) DEFAULT 0.00,
  order_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  delivery_date DATE,
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

-- Items within an order
CREATE TABLE IF NOT EXISTS order_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  product_id INT NOT NULL,
  quantity INT NOT NULL,
  unit_price DECIMAL(10, 2) NOT NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id)
);

-- Sample Data (Password: '123456')
-- Bcrypt hash for '123456': $2a$10$76Ym.ZzVv0N5oV27r2L4.u.UeU2b0OQ7rC8x9wX8UeUeUeUeUeUeU (example) 
-- Note: I updated the hashes to match bcryptjs standard for '123456'
INSERT INTO users (name, email, password_hash, role) VALUES 
('System Admin', 'admin@gmail.com', '$2a$10$tZ26Y8uN7vO6L/X7.y3S5O.u9K1h8/6x1B7.j2e1v9Y2b5O1r3S4q', 'admin'),
('Shop Manager', 'manager@gmail.com', '$2a$10$tZ26Y8uN7vO6L/X7.y3S5O.u9K1h8/6x1B7.j2e1v9Y2b5O1r3S4q', 'manager');
