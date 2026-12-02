const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const teacherRoutes = require('./routes/teachers');
const studentRoutes = require('./routes/students');
const resultRoutes = require('./routes/results');
const adminRoutes = require('./routes/admin');
const contactRoutes = require('./routes/contact');
const assignmentRoutes = require('./routes/assignments');
const promotionRoutes = require('./routes/promotion');

const app = express();

// Middleware
app.use(cors({ origin: process.env.CLIENT_URL || 'http://localhost:3000', credentials: true }));
app.use(express.json());

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/teachers', teacherRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/results', resultRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/assignments', assignmentRoutes);
app.use('/api/promotion', promotionRoutes);

// Health check
app.get('/api/health', (req, res) => res.json({ status: 'Borngreat School API running ✓' }));

// Unknown /api URLs return a JSON 404 (instead of the React home page)
app.use('/api', (req, res) => {
  res.status(404).json({ message: `API route not found: ${req.originalUrl}` });
});

// Serve React build in production
if (process.env.NODE_ENV === 'production') {
  const buildPath = path.join(__dirname, '../client/build');
  app.use(express.static(buildPath));
  // All non-API routes → React app
  app.use((req, res) => {
    res.sendFile(path.join(buildPath, 'index.html'));
  });
}

// Start server first, then connect to MongoDB
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`✓ Server running on port ${PORT}`));

// Connect to MongoDB
mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log('✓ MongoDB connected'))
  .catch(err => {
    console.error('✗ MongoDB connection error:', err.message);
    process.exit(1);
  });
