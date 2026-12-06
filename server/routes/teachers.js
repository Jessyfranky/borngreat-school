const express = require('express');
const User = require('../models/User');
const { protect, adminOnly } = require('../middleware/authMiddleware');

const router = express.Router();

// School class order, lowest to highest
const CLASS_ORDER = [
  'Lower Reception', 'Upper Reception',
  'Nursery 1', 'Nursery 2',
  'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5',
  'JSS 1', 'JSS 2', 'JSS 3',
  'SS 1', 'SS 2', 'SS 3',
];
const rank = (c) => {
  const i = CLASS_ORDER.indexOf(c);
  return i === -1 ? 999 : i;
};

// POST /api/teachers — Create teacher (admin only, or first setup)
router.post('/', async (req, res) => {
  try {
    const { fullName, subject, phone, pin, adminSecret } = req.body;

    // Simple admin secret for setup — change in production
    if (adminSecret !== (process.env.ADMIN_SECRET || 'borngreat-admin-2024')) {
      return res.status(403).json({ message: 'Not authorized to create teachers' });
    }

    if (!fullName) return res.status(400).json({ message: 'Full name is required' });

    const staffId = await User.generateStaffId();

    const teacher = await User.create({
      role: 'teacher',
      staffId,
      fullName,
      subject,
      phone,
      pin: pin || '1234',
      mustChangePin: true
    });

    res.status(201).json({
      message: 'Teacher created',
      teacher: {
        staffId: teacher.staffId,
        fullName: teacher.fullName,
        subject: teacher.subject,
        defaultPin: pin || '1234'
      }
    });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// GET /api/teachers/classes
// Classes that currently have active students, PLUS any classes assigned to this
// teacher (so a newly-assigned class like SS 1 shows up before its first student),
// listed in school order.
router.get('/classes', protect, async (req, res) => {
  try {
    const withStudents = await User.distinct('className', {
      role: 'student',
      isActive: true,
      isArchived: { $ne: true },
    });
    const assigned = req.user?.role === 'teacher' ? (req.user.classes || []) : [];

    const classes = [...new Set([...withStudents, ...assigned])]
      .filter(Boolean)
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

    res.json({ classes });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

module.exports = router;
