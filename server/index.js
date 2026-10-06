/**
 * ⚠️ DEPRECATED - Express.js Version
 * 
 * This file has been replaced by the NestJS implementation.
 * See the new structure in src/ directory.
 * 
 * Migration Guide: MIGRATION_GUIDE.md
 * NestJS Docs: NESTJS_MIGRATION.md
 * 
 * To use the new NestJS version:
 * 1. Run: npm install
 * 2. Copy .env.example to .env
 * 3. Run: npm run start:dev
 */

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');
const buildRoutes = require('./routes/buildRoutes');

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// MongoDB Connection
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log('✅ MongoDB connected successfully'))
  .catch((err) => console.error('❌ MongoDB connection error:', err));

// Routes
app.use('/api', buildRoutes);

// Health check route
app.get('/', (req, res) => {
  res.json({ message: 'CI/CD Platform Backend is running!' });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Error:', err.stack);
  res.status(500).json({ error: 'Something went wrong!', message: err.message });
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});
