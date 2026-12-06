const express  = require('express');
const mongoose = require('mongoose');
const User     = require('../models/User');
const Result   = require('../models/Result');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();

// The school's class ladder, lowest to highest
const CLASS_ORDER = [
  'Lower Reception', 'Upper Reception',
  'Nursery 1', 'Nursery 2',
  'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5',
  'JSS 1', 'JSS 2', 'JSS 3',
  'SS 1', 'SS 2', 'SS 3',
];

const nextClassOf = (c) => {
  const i = CLASS_ORDER.indexOf(c);
  return i >= 0 && i < CLASS_ORDER.length - 1 ? CLASS_ORDER[i + 1] : null; // SS 3 -> null (graduate)
};

const staffOnly = (req, res, next) => {
  if (!['teacher', 'admin'].includes(req.user.role)) {
    return res.status(403).json({ message: 'Staff access only' });
  }
  next();
};

// Admin can manage any class. A teacher can only manage the classes assigned to them.
const canManage = (user, className) => {
  if (user.role === 'admin') return true;
  const mine = user.classes || [];
  return mine.length === 0 || mine.includes(className);
};

const cleanIds = (ids) => (Array.isArray(ids) ? ids : []).filter(id => mongoose.isValidObjectId(id));

// ── GET /api/promotion/students?className=&session= ──────────────────────────
// Active students in a class, flagged by whether their Third Term result exists
router.get('/students', protect, staffOnly, async (req, res) => {
  try {
    const { className, session } = req.query;
    if (!className || !session) return res.status(400).json({ message: 'className and session are required' });
    if (!canManage(req.user, className)) return res.status(403).json({ message: 'This class is not assigned to you' });

    const students = await User.find({ role: 'student', className, isArchived: { $ne: true } })
      .select('studentId fullName className section')
      .sort({ fullName: 1 })
      .lean();

    const done = await Result.find({
      studentId: { $in: students.map(s => s.studentId) },
      term: 'Third Term',
      session,
    }).select('studentId').lean();
    const doneSet = new Set(done.map(r => r.studentId));

    res.json({
      students: students.map(s => ({ ...s, thirdTermDone: doneSet.has(s.studentId) })),
      nextClass: nextClassOf(className),
    });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ── POST /api/promotion/promote ──────────────────────────────────────────────
// body: { studentIds: [], toClass, session, force? }
// Student ID, PIN and ALL previous results stay exactly as they are.
router.post('/promote', protect, staffOnly, async (req, res) => {
  try {
    const { studentIds, toClass, session, force } = req.body;
    const ids = cleanIds(studentIds);
    if (ids.length === 0) return res.status(400).json({ message: 'Select at least one student' });
    if (!CLASS_ORDER.includes(toClass)) return res.status(400).json({ message: 'Invalid destination class' });
    if (!session) return res.status(400).json({ message: 'Session is required' });

    const students = await User.find({ _id: { $in: ids }, role: 'student', isArchived: { $ne: true } });

    const doneSet = new Set(
      (await Result.find({
        studentId: { $in: students.map(s => s.studentId) },
        term: 'Third Term',
        session,
      }).select('studentId').lean()).map(r => r.studentId)
    );

    const promoted = [];
    const skipped  = [];

    for (const s of students) {
      if (!canManage(req.user, s.className)) {
        skipped.push({ fullName: s.fullName, reason: 'Class not assigned to you' });
        continue;
      }
      if (s.className === toClass) {
        skipped.push({ fullName: s.fullName, reason: 'Already in this class' });
        continue;
      }
      if (!force && !doneSet.has(s.studentId)) {
        skipped.push({ fullName: s.fullName, reason: `No Third Term result for ${session}` });
        continue;
      }
      const fromClass = s.className;
      await User.updateOne(
        { _id: s._id },
        {
          $set:  { className: toClass },
          $push: { classHistory: { fromClass, toClass, session, promotedAt: new Date(), promotedBy: req.user._id } },
        }
      );
      promoted.push(s.fullName);
    }

    res.json({
      message: `${promoted.length} student(s) promoted to ${toClass}`,
      promoted: promoted.length,
      skipped,
    });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ── POST /api/promotion/archive ──────────────────────────────────────────────
// body: { studentIds: [], reason }   (e.g. "Graduated", "Transferred", "Withdrawn")
router.post('/archive', protect, staffOnly, async (req, res) => {
  try {
    const { studentIds, reason } = req.body;
    const ids = cleanIds(studentIds);
    if (ids.length === 0) return res.status(400).json({ message: 'Select at least one student' });

    const students = await User.find({ _id: { $in: ids }, role: 'student', isArchived: { $ne: true } });
    let archived = 0;
    const skipped = [];

    for (const s of students) {
      if (!canManage(req.user, s.className)) {
        skipped.push({ fullName: s.fullName, reason: 'Class not assigned to you' });
        continue;
      }
      await User.updateOne({ _id: s._id }, {
        $set: {
          isArchived:    true,
          isActive:      false,          // blocks login
          archivedAt:    new Date(),
          archiveReason: reason || 'Graduated',
          archivedClass: s.className,
        },
      });
      archived++;
    }
    res.json({ message: `${archived} student(s) archived`, archived, skipped });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ── POST /api/promotion/restore (admin only) ─────────────────────────────────
router.post('/restore', protect, async (req, res) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ message: 'Only the admin can restore students' });
    const ids = cleanIds(req.body.studentIds);
    if (ids.length === 0) return res.status(400).json({ message: 'Select at least one student' });

    const result = await User.updateMany(
      { _id: { $in: ids }, role: 'student', isArchived: true },
      { $set: { isArchived: false, isActive: true }, $unset: { archivedAt: '', archiveReason: '', archivedClass: '' } }
    );
    res.json({ message: `${result.modifiedCount} student(s) restored` });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ── GET /api/promotion/archived?className=&search= ───────────────────────────
router.get('/archived', protect, staffOnly, async (req, res) => {
  try {
    const { className, search } = req.query;
    const filter = { role: 'student', isArchived: true };
    if (className) filter.archivedClass = className;
    if (search)    filter.fullName = { $regex: search, $options: 'i' };

    // Teachers only see archived students from their own classes
    if (req.user.role === 'teacher' && (req.user.classes || []).length > 0) {
      filter.archivedClass = className
        ? (req.user.classes.includes(className) ? className : '__none__')
        : { $in: req.user.classes };
    }

    const students = await User.find(filter)
      .select('studentId fullName archivedClass archiveReason archivedAt')
      .sort({ archivedAt: -1 })
      .lean();
    res.json({ students });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

module.exports = router;
